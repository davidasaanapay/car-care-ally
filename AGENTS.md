# Architecture rules

- Queue customer email events in database triggers and resolve recipients on the server; this covers guest and account bookings without trusting browser-supplied addresses or message bodies.
- Keep email attempts and provider delivery events separate; provider acceptance is not proof of inbox delivery.
- Database email webhooks use private, per-event callback tokens; callbacks can only dispatch the already-stored event and cannot supply recipients or message content.
- Cache personal assistant answers per account and never serve legacy unowned answers; vehicle conversations can contain private information.