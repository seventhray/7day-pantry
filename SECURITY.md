# Security

Please report a security problem in private, to dev@viiono.me. Say what you found and how to see it happen.

Please don't open a public issue for it before it is fixed, and don't try things out on households at 7daypantry.com that aren't yours.
`npm run setup` and `npm run dev` give you a server of your own to try them on.

What matters most:

- anything by which the server, or someone outside a household, can read or change what is in it. docs/ENCRYPTION.md says what is
  promised, and what is not
- a way to stay in a household after being taken out
- a way through the gateway to the database, or to the server's own network
- a way to lose people's data

Fixes go into the newest version. Older versions get none.
