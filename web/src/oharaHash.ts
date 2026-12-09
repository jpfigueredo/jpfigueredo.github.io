// The part of the page address handed on to the embedded Ohara app: its own
// routes live in the hash (#/obras/<id>, #/trilhas/<id>...). Only a hash made
// of "#/" and lower-case letters, digits, "-" and "/" is passed; anything else
// (markup, a scheme, a query, percent-encoding, upper case) is dropped and the
// app opens at its start.
const OHARA_HASH = /^#\/[a-z0-9/-]*$/;

export function oharaHash(hash: string): string {
  return OHARA_HASH.test(hash) ? hash : '';
}
