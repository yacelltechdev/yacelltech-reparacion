import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } });

test('repair API protects existing additional charges for Caja', async (t) => {
  const first = { id: 101, desc: 'Cargo de prueba', monto: 100 };
  const second = { id: 102, desc: 'Otra pieza de prueba', monto: 200 };
  let stored;
  let writes;
  let changedConcurrently;
  const db = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/rest/v1/repairs' || url.searchParams.get('id') !== 'eq.1') {
      res.writeHead(404).end();
      return;
    }
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([{ cargosAdicionales: stored }]));
      return;
    }
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const update = JSON.parse(Buffer.concat(body).toString());
    if (changedConcurrently) stored = JSON.stringify([first, second]);
    const guard = url.searchParams.get('cargosAdicionales');
    const matches = guard === null || guard === (stored === null ? 'is.null' : 'eq.' + stored);
    if (matches) {
      writes++;
      if ('cargosAdicionales' in update) stored = update.cargosAdicionales;
    }
    if (url.searchParams.has('select')) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(matches ? [{ id: 1 }] : []));
    } else {
      res.writeHead(204).end();
    }
  });
  await new Promise((resolve) => db.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => db.close(resolve)));

  // The route uses the real SDK pointed at a local fixture. Never touch a real order.
  for (const [name, value] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${db.address().port}`,
    SUPABASE_SERVICE_ROLE_KEY: 'test-local-database-key',
    REPAIR_SESSION_SECRET: 'test-local-session-key',
  })) {
    const prior = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (prior === undefined) delete process.env[name];
      else process.env[name] = prior;
    });
  }

  const { PATCH } = await jiti.import('../src/app/api/repairs/[id]/route.ts');
  const { createRepairSession, REPAIR_SESSION_COOKIE } = await jiti.import('../src/lib/repair-session.ts');
  const { canRemoveAdditionalCharge } = await jiti.import('../src/lib/additional-charge-permissions.ts');

  async function update(payload, role, cookieValue) {
    const headers = { 'Content-Type': 'application/json' };
    if (role || cookieValue) headers.Cookie = REPAIR_SESSION_COOKIE + '=' + (cookieValue ?? createRepairSession(role));
    const req = new Request('http://localhost/api/repairs/1', {
      method: 'PATCH', headers, body: JSON.stringify(payload),
    });
    return PATCH(req, { params: Promise.resolve({ id: '1' }) });
  }

  for (const example of [
    { name: 'Caja puede agregar', role: 'caja', next: [first, second], expected: 200 },
    { name: 'Caja puede editar sin cambiar identidad', role: 'caja', next: [{ ...first, monto: 175 }], expected: 200 },
    { name: 'Caja no puede quitar un cargo existente', role: 'caja', next: [], expected: 403 },
    { name: 'Caja no puede quitar y reemplazar en la misma edición', role: 'caja', next: [second], expected: 403 },
    { name: 'Se requiere iniciar sesión para quitar un cargo', next: [], expected: 401 },
    { name: 'Una cookie inválida no confirma el permiso', cookieValue: 'invalid-cookie', next: [], expected: 401 },
    { name: 'Admin conserva el permiso', role: 'admin', next: [], expected: 200 },
    { name: 'Taller conserva el permiso', role: 'tech', next: [], expected: 200 },
    { name: 'Una edición simultánea no pierde un cargo', role: 'caja', next: [{ ...first, monto: 150 }], concurrent: true, expected: 409 },
  ]) {
    await t.test(example.name, async () => {
      stored = JSON.stringify([first]);
      writes = 0;
      changedConcurrently = example.concurrent ?? false;
      const response = await update({ cargosAdicionales: example.next }, example.role, example.cookieValue);
      assert.equal(response.status, example.expected, JSON.stringify(await response.json()));
      assert.equal(writes, example.expected === 200 ? 1 : 0);
      assert.deepEqual(JSON.parse(stored), example.expected === 200 ? example.next : example.concurrent ? [first, second] : [first]);
    });
  }
  await t.test('Puede agregar cuando el registro no tiene cargos guardados', async () => {
    stored = null;
    writes = 0;
    changedConcurrently = false;
    assert.equal((await update({ cargosAdicionales: [first] }, 'caja')).status, 200);
    assert.equal(writes, 1);
  });
  await t.test('Los controles siguen el rol existente', () => {
    assert.equal(canRemoveAdditionalCharge('caja'), false);
    assert.equal(canRemoveAdditionalCharge(undefined), false);
    assert.equal(canRemoveAdditionalCharge('admin'), true);
    assert.equal(canRemoveAdditionalCharge('tech'), true);
  });
});
