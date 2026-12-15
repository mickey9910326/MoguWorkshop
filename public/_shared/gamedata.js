// Reader for the published game data (mabires). See
// mabinogi-project-infos MoguWorkshop/tasks/002-gamedata.md.
//
//   const gd = gamedata();            // tw, from mabires.moguforge.com
//   const v  = await gd.latest();     // { version: 'v174-s15', … }
//   const items = await gd.table('sim/equip');
//   img.src = gd.imageUrl('inv', 40745);
//
// Tables are gzipped JSON; the browser inflates them from Content-Encoding, so
// nothing here decompresses by hand.

export const DEFAULT_BASE = 'https://mabires.moguforge.com';
export const DEFAULT_REGION = 'tw';

// Image paths match prilus (mabires3.pril.cc) exactly but for the host, so a
// page can swap one for the other. Fixed by the task's "對外承諾".
const IMAGE_DIR = {
  inv: 'invimage',
  skill: 'skillimage',
  condition: 'characterconditionimage',
  title: 'titleimage',
};

export function imagePath(kind, id, region = DEFAULT_REGION) {
  const dir = IMAGE_DIR[kind];
  if (!dir) throw new Error(`unknown image kind: ${kind}`);
  return `${dir}/${region}/${id}/${id}.png`;
}

export function gamedata(options = {}) {
  const base = (options.base ?? DEFAULT_BASE).replace(/\/+$/, '');
  const region = options.region ?? DEFAULT_REGION;
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  let latestPromise = null;
  const tables = new Map();

  async function getJson(url) {
    const res = await fetchImpl(url, { mode: 'cors' });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`);
    return res.json();
  }

  // latest.json is written after the directory it points at, so following it
  // can never land on a half-published version.
  function latest() {
    if (!latestPromise) {
      latestPromise = getJson(`${base}/gamedata/${region}/latest.json`).catch((e) => {
        latestPromise = null;
        throw e;
      });
    }
    return latestPromise;
  }

  // One in-flight promise per table: the slot pickers all ask for sim/equip at
  // once on first paint.
  function table(name) {
    if (!tables.has(name)) {
      const p = latest()
        .then((v) => getJson(`${base}/gamedata/${region}/${v.version}/${name}.json.gz`))
        .catch((e) => {
          tables.delete(name);
          throw e;
        });
      tables.set(name, p);
    }
    return tables.get(name);
  }

  return {
    base,
    region,
    latest,
    table,
    imageUrl: (kind, id) => `${base}/${imagePath(kind, id, region)}`,
  };
}
