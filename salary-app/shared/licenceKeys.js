/**
 * The PUBLIC halves of the keys licences are signed with (v2.62.0).
 *
 * Only the public half lives in the code. The private half is a file Dinesh
 * keeps (HRMS-licence-PRIVATE-key.pem) and loads into deploy/licence/
 * Licence-Maker.html to make a key; it is never committed and never on a
 * client's server.
 *
 * A LIST, so a key can be replaced without stranding the licences already
 * issued: add the new public key with a new id, make new licences with it, and
 * remove the old one only once nobody runs on it. A licence names its `kid`;
 * one that names none is checked against every key here.
 *
 * SPKI DER, base64 - what `crypto.createPublicKey({ format: 'der', type: 'spki' })`
 * reads and what WebCrypto `exportKey('spki')` writes.
 */
export const LICENCE_PUBLIC_KEYS = [
  { kid: 'k1', spki: 'MCowBQYDK2VwAyEAN6Ru5TXG3j5SDDc2xoD40fGH7IchtTodNmBXxGBJeDU=' },
];
