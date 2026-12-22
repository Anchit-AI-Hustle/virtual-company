// SHA-256 of the owner's first sign-in link. The link itself is 192 random bits, is never stored
// in this repo, and stops working after its first use. To recover from a lost device, put the
// hash of a new random link here and deploy.
export const FIRST_KEY_HASH = 'e7093039213b0254a951b61656f6e734cd3be3d66d8544d30a033c0bc6d09f81';
