# Known security advisories

The Security CI job runs `cargo-deny` on the root `Cargo.lock` and fails on every advisory below. They are listed here instead of being ignored in `deny.toml`, so the job stays red until each one is fixed.

A release may merge with Security red only if every failing ID is in this file. A new ID blocks the merge.

Last checked: 2026-12-26, against 12.4 (0.5.28-ideaflow.12.4). All of these already ship in 12.4.

| Crate | Advisory | Why it is still here | Re-check |
| --- | --- | --- | --- |
| curve25519-dalek 4.1.3 and 5.0.0 | RUSTSEC-2026-0620 | 5.0.0 comes from ed25519-dalek and iroh-base. Its fix, 5.1.0, was published 2026-11-29, so our one-month rule allows it from 2026-12-29. 4.1.3 comes from crypto_box 0.9.1 through mesh-llm; no stable crypto_box uses a fixed version, so this ID stays listed after the 5.x upgrade. | 2026-12-29 |
| zip 8.6.0 | RUSTSEC-2026-0367, RUSTSEC-2026-0368, RUSTSEC-2026-0369, RUSTSEC-2026-0429, RUSTSEC-2026-0545, RUSTSEC-2026-0546, RUSTSEC-2026-0547, RUSTSEC-2026-0548 | Required by mesh-llm 0.76.2, which asks for zip 8.6; the fixes need zip 9. By reading its source, mesh-llm unpacks with its own loop and `enclosed_name` path checks, does not call `ZipArchive::extract` or `ZipStreamReader`, and enables only the deflate feature, so AES and the legacy decoders are not built. Needs a mesh-llm release on zip 9. | 2027-01-26 |
| rmcp 1.8.0 | RUSTSEC-2026-0462 | Used by buzz-agent; the fix needs rmcp 3.9, a major upgrade. buzz-agent enables only the child-process client, not the Streamable HTTP client this advisory is about. The rmcp 3.x copies are already on 3.9.0. | 2027-01-26 |
| kube-client 2.0.1 | RUSTSEC-2026-0600 | Used by buzz-backend-kubernetes, which ships inside the desktop app. The advisory is about the `openssl-tls` feature; we build with `rustls-tls` instead, so the affected code is not built. The fix needs a major upgrade to kube 4.2.1 or later. | 2027-01-26 |
| libsqlite3-sys 0.38.2 | RUSTSEC-2026-0459 | Pinned through rusqlite 0.40 by mesh-llm, and the desktop app must match mesh-llm's SQLite version. The fix needs 0.39. Needs a mesh-llm release. | 2027-01-26 |
| chrono 0.4.45 | RUSTSEC-2026-0543 | Unmaintained, no safe upgrade. Used across our own crates and dependencies. | 2027-01-26 |
| humantime 2.3.0 | RUSTSEC-2026-0542 | Unmaintained, no safe upgrade. Comes through hf-xet and mesh-llm. | 2027-01-26 |
| unsafe-libyaml 0.2.11 | RUSTSEC-2024-0449 | Unmaintained, no safe upgrade. Comes through serde_yaml. | 2027-01-26 |
| zvariant 5.15.0, zvariant_derive 5.15.0, zbus_names 4.3.4 | RUSTSEC-2026-0370, RUSTSEC-2026-0372, RUSTSEC-2026-0371 | Unmaintained, no safe upgrade. Comes through zbus, used by the Linux keyring store. | 2027-01-26 |

## Fixed by PR 123

These also fail until the dependency upgrades in PR 123 land. That PR removes this section.

RUSTSEC-2026-0346, RUSTSEC-2026-0347, RUSTSEC-2026-0348, RUSTSEC-2026-0349, RUSTSEC-2026-0365, RUSTSEC-2026-0381, RUSTSEC-2026-0382, RUSTSEC-2026-0383, RUSTSEC-2026-0385, RUSTSEC-2026-0487, RUSTSEC-2026-0488, RUSTSEC-2026-0489, RUSTSEC-2026-0490, RUSTSEC-2026-0491, RUSTSEC-2026-0506, RUSTSEC-2026-0507, RUSTSEC-2026-0508, RUSTSEC-2026-0509, RUSTSEC-2026-0513, RUSTSEC-2026-0514, RUSTSEC-2026-0515, RUSTSEC-2026-0516, RUSTSEC-2026-0517, RUSTSEC-2026-0518, RUSTSEC-2026-0519, RUSTSEC-2026-0520, RUSTSEC-2026-0539, RUSTSEC-2026-0540, RUSTSEC-2026-0541, RUSTSEC-2026-0556, RUSTSEC-2026-0557, RUSTSEC-2026-0558, RUSTSEC-2026-0592, RUSTSEC-2026-0649, RUSTSEC-2026-0650, RUSTSEC-2026-0659
