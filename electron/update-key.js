'use strict';
// Öffentlicher Ed25519-Schlüssel für Updates. Nur Releases, die mit dem
// passenden privaten Schlüssel (GitHub-Secret UPDATE_SIGNING_KEY) signiert
// wurden, werden installiert.
module.exports = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEApyvlPJgHcznLbSL9d5n7uZK8wAxR6tQGXt7V94uWWiQ=
-----END PUBLIC KEY-----
`;
