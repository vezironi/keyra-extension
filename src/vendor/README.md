# Vendored libraries

Copied unmodified from npm (MIT licensed, licenses alongside) so the extension
needs no build step and no remote code. The dev dependency versions in
`package.json` are pinned to the same releases; refresh by copying the files
again from `node_modules` and updating the hashes below.

- `@noble/hashes` 2.5.0 -> `noble/hashes/` (argon2, blake2, hkdf, hmac, sha2 and their imports)
- `@noble/ciphers` 2.5.0 -> `noble/ciphers/` (chacha and its imports)

Files are marked `-text` in `.gitattributes`, so these SHA-256 values hold on every platform.

```
c96a6beb67b88468af0382109bad1bd81e1262a59d2bbbec389043c388d29f46  hashes/_blake.js
42e514786ef8c7f68c07c9c421a3163541106fd1bec17b97ca3237335cce1807  hashes/_md.js
7d77cd3ac53dff972d8b1287c179a704c073f1699c9b9ecb701bec6d37d29c04  hashes/_u64.js
571efbae4b89c5c5ce644fd5baa68e46e216bd072075febde2e5143fadbe0206  hashes/argon2.js
a522dd81e452c1c69c589832fb5d59c15bf5139d6f006c85b92cc26dfee9ef39  hashes/blake2.js
de2273ee2b59094eaf00e25b6c24dcb31de1c52b9e1ccf089ef454f1953c397a  hashes/hkdf.js
45426a78e9df007643354b42d3b5be317751816e08123c096f90d91f703013b4  hashes/hmac.js
795faf0867cf58ba80587d2b0e717228c75522b45fed04859745e0e5dec69ee6  hashes/sha2.js
5b3845842f4fb7c85cf33eb1071ed1d8db73a7405a72e17223c1d74b6e78f212  hashes/utils.js
08e062a4ba5ce43666d7a7409de733b21603f217636566ea2c3824bdbe7664fb  ciphers/_arx.js
0b347c41a612fe3079948fdbd22f265855111327fa4316f7e832f81512360c3b  ciphers/_poly1305.js
6ec0485a20a9af50377aa56f4432a9904654a10ddbfaf815bca6d2cb84afb099  ciphers/chacha.js
2241b5d1811b3ce09ccac0f392cfb71e4962584f035b164e2f1ca5b5d4619fa7  ciphers/utils.js
4f221aee6e072336700c408c68ab3b96a3fc09f6aebe6f48f1bd99e5ef13faec  hashes/LICENSE
f36671a5487c9c5050efacb58011c37c24c55a889803cb036cf9d9a6347c1e2d  ciphers/LICENSE
```
