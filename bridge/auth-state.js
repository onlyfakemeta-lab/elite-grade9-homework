// Baileys auth state kept in Postgres, so the session survives restarts/redeploys
// on hosts without a persistent disk.
import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys';

export async function pgAuthState(pool) {
  await pool.query('create table if not exists wa_auth (k text primary key, v text not null)');
  const rd = async k => {
    const r = await pool.query('select v from wa_auth where k=$1', [k]);
    return r.rows[0] ? JSON.parse(r.rows[0].v, BufferJSON.reviver) : null;
  };
  const wr = (k, val) => pool.query(
    'insert into wa_auth(k,v) values($1,$2) on conflict (k) do update set v=excluded.v', [k, JSON.stringify(val, BufferJSON.replacer)]);
  const del = k => pool.query('delete from wa_auth where k=$1', [k]);

  const creds = (await rd('creds')) || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const out = {};
          for (const id of ids) {
            let v = await rd(`${type}-${id}`);
            if (type === 'app-state-sync-key' && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
            out[id] = v;
          }
          return out;
        },
        set: async data => {
          for (const type in data) for (const id in data[type]) {
            const v = data[type][id];
            await (v ? wr(`${type}-${id}`, v) : del(`${type}-${id}`));
          }
        },
      },
    },
    saveCreds: () => wr('creds', creds),
    wipe: () => pool.query('delete from wa_auth'),
  };
}
