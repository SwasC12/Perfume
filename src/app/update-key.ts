// Public key that verifies over-the-air updates. scripts/release-update.mjs signs them with the private key
// kept only on the build PC (%USERPROFILE%/.kaua/update-signing-key.pem). Never commit that file.
export const UPDATE_PUBLIC_KEY = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEJ5hMWvsoYjOrVGXUIV8owrHnGHFl/Jvu5ZctOT71hephUl0nKl0psNuNyDDSIrjI7X5nTplzw6n/UIw5nQrYbA==';
