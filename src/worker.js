// Worker entry: /api/drops/* is handled here, everything else is static assets.
import { handleDrops } from './drops/api.js';

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith('/api/drops/')) return handleDrops(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
};
