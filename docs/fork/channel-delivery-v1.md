# Channel delivery v1 (Steer now / Queue)

A channel-wide preference for how new Buzz messages reach Paseo. It is separate from the per-message modes in `dm-admission-v1` and gives no admission authority. Queue and Steer semantics stay with the bridge.

Both records are kind 30078 with exactly one tag, `["d", …]`. `key` is `sha256("paseo-channel-delivery-v1:" + channelId)`, so a community-readable coordinate never names a private channel. The mode itself is plain text.

| Record | Author | d tag | Content |
|---|---|---|---|
| Request | Jacob, pinned | `paseo-channel-delivery-request-v1:<key>` | `{"v":1,"mode":"steer"\|"queue"}` |
| State | bridge, pinned | `paseo-channel-delivery-state-v1` | `{"v":1,"at":<created_at>,"channels":[{"key","mode","changeable","request":null\|{"id","at","outcome":"applied"\|"rejected"}}]}` |

The bridge verifies id, signature, author, exact tags and grammar, that the key is one of its current routes, and current signed private exact-two membership. It applies only the newest request and only one newer than any it already handled, once. It re-signs state after any change, including command-line changes, and at least every 10 minutes.

The client shows the mode from authentic bridge state only. A newest authentic malformed state is unknown. A request is pending until state names that exact request or a later one, unconfirmed after 5 minutes, and state older than 20 minutes is stale. Without bridge state P2 shows Delivery unknown and other channels show no control. A request older than the channel's latest setting is rejected. A device clock more than 60 seconds off can show unknown or have its request ignored; neither is shown as confirmed. Relay acceptance is never shown as confirmation. The client never retries or re-signs a request by itself.
