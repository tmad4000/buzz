use super::*;

pub(super) fn log_event_rejection(event: &nostr::Event, status: u16, error: &str) {
    eprintln!(
        "{}",
        crate::link_preview_tags::rejection_diagnostic(event, status, error)
    );
}

/// Response from `POST /events`.
#[derive(Debug, Deserialize, serde::Serialize)]
pub struct SubmitEventResponse {
    pub event_id: String,
    pub accepted: bool,
    pub message: String,
}

/// Per-request deadline for `POST /events`, covering headers and body. The
/// shared client has none, so a half-open connection would otherwise hang the
/// send forever. A timeout is ambiguous: callers must retry the same event id.
pub(super) const SUBMIT_REQUEST_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// POST an already-signed event to an explicit relay with an explicit owner.
///
/// Deferred/scoped publication uses this form so a workspace or identity
/// switch cannot retarget either the event or its NIP-98 authentication after
/// the operation captured its `(relay, owner)` scope.
pub async fn submit_signed_event_at_with_keys(
    event: &nostr::Event,
    state: &AppState,
    api_base_url: &str,
    keys: &nostr::Keys,
) -> Result<SubmitEventResponse, String> {
    submit_signed_event_within(event, state, api_base_url, keys, SUBMIT_REQUEST_TIMEOUT).await
}

/// Production body of [`submit_signed_event_at_with_keys`]; tests shorten `timeout`.
pub(super) async fn submit_signed_event_within(
    event: &nostr::Event,
    state: &AppState,
    api_base_url: &str,
    keys: &nostr::Keys,
    timeout: std::time::Duration,
) -> Result<SubmitEventResponse, String> {
    if event.pubkey != keys.public_key() {
        return Err("signed event does not match the publishing identity".to_string());
    }
    crate::relay_admission::wait_for_rate_limit().await;
    let url = format!("{}/events", api_base_url.trim_end_matches('/'));
    let body_bytes = event.as_json().into_bytes();
    crate::egress_guard::assert_no_key_backup_bytes(&body_bytes, "relay event submit")?;
    let auth_header = build_nip98_auth_header_for_keys(keys, &Method::POST, &url, &body_bytes)?;

    let response = build_authenticated_relay_request(
        &state.http_client,
        Method::POST,
        &url,
        &auth_header,
        Some(body_bytes),
        None,
        Some(timeout),
    )
    .send()
    .await
    .map_err(|e| classify_request_error(&e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error = relay_error_message(response).await;
        if status.is_client_error() {
            log_event_rejection(event, status.as_u16(), &error);
        }
        return Err(error);
    }

    let result: SubmitEventResponse = parse_json_response(response).await?;
    if !result.accepted {
        return Err(format!("relay rejected event: {}", result.message));
    }

    Ok(result)
}

/// Sign with an explicit identity and POST the event to an explicit relay.
///
/// The caller owns the signer lifetime. This is important for deferred work:
/// an in-process identity swap cannot retarget the event or its NIP-98 auth
/// after the caller has validated which identity the operation belongs to.
pub async fn submit_event_at_with_keys(
    builder: nostr::EventBuilder,
    state: &AppState,
    api_base_url: &str,
    keys: &nostr::Keys,
) -> Result<SubmitEventResponse, String> {
    let event = builder
        .sign_with_keys(keys)
        .map_err(|e| format!("failed to sign event: {e}"))?;
    submit_signed_event_at_with_keys(&event, state, api_base_url, keys).await
}

/// Build and submit an event to the currently active workspace relay.
pub async fn submit_event(
    builder: nostr::EventBuilder,
    state: &AppState,
) -> Result<SubmitEventResponse, String> {
    let api_base_url = relay_api_base_url_with_override(state);
    let keys = state.signing_keys()?;
    submit_event_at_with_keys(builder, state, &api_base_url, &keys).await
}

/// Like `submit_event_with_keys`, but also returns the signed event's
/// `created_at`. Callers that persist it as an event cursor need the signed
/// event's own second: a clock read after publishing can land a second later
/// and exclude other events stamped in the event's real second.
pub async fn submit_event_with_keys_created_at(
    builder: nostr::EventBuilder,
    state: &AppState,
    keys: &nostr::Keys,
    auth_tag: Option<&str>,
) -> Result<(SubmitEventResponse, i64), String> {
    let event = builder
        .sign_with_keys(keys)
        .map_err(|e| format!("failed to sign event: {e}"))?;
    let created_at = event.created_at.as_secs() as i64;
    let result = super::submit_signed_event_with_keys(&event, state, keys, auth_tag).await?;
    Ok((result, created_at))
}
