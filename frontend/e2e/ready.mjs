import { API_BASE } from './fixtures.mjs';

export default async function ready(config) {
  const frontend = config.projects[0].use.baseURL;
  for (const api of [API_BASE, frontend + '/api/v1']) {
    const res = await fetch(api + '/health');
    if (!res.ok || (await res.json()).database !== 'connected')
      throw Error('E2E requires a connected PostgreSQL backend');
  }
  const page = await fetch(frontend);
  if (!page.ok || !(await page.text()).includes('id="root"')) throw Error('Frontend is unavailable');
}
