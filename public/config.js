// Where the AI helper lives. Empty means the helper is not offered and the
// finder works exactly as before. On a developer's own machine the local test
// helper is used; on the public site, the deployed one (set once it exists).
const DEPLOYED = '';
export const ASSIST_URL = location.hostname === 'localhost' ? 'http://localhost:4174/suggest' : DEPLOYED;
