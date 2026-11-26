import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createHmac, randomUUID } from 'node:crypto';
import { createApp } from '../api/app.mjs';
import { migrate, pool } from '../api/db.mjs';
import { seed, demoPassword } from '../api/seed.mjs';
import { expireOrders } from '../api/commerce.mjs';

const app = createApp();
const root = '/api/v1';
const addr = '29 Demo Avenue, Test City';
const post = (agent,path,body) => agent.post(root+path).send(body);
const list = sku => ({quantity:1});
async function agent(email) {
  const client = request.agent(app);
  const result = await post(client,'/session',{email:email+'@marketsphere.test',password:demoPassword});
  expect(result.status).toBe(200);
  return client;
}
async function customer() {
  const client = request.agent(app);
  const result = await post(client,'/accounts',{email:randomUUID()+'@example.test',password:demoPassword});
  expect(result.status).toBe(200);
  return client;
}
async function fixture(stock=10) {
  const vendor = await agent('seller');
  const code = 'T-' + randomUUID().slice(0,12);
  const result = await post(vendor,'/seller/products',{name:'Test '+code,description:'Integration test product',category:'Home',variant:'Standard',code,price:4500,stock});
  expect(result.status).toBe(201);
  const product = await request(app).get(root+'/catalog/'+result.body.id);
  return { id:result.body.id, sku:product.body.variants[0].id, vendor };
}
function reserve(client, key=randomUUID(), code) {
  return client.post(root+'/checkout').set('Idempotency-Key',key).send({address:addr,code});
}
async function add(client, sku) {
  const result=await client.put(root+'/cart/'+sku).send(list(sku));
  expect(result.status).toBe(200);
}
function webhook(provider, data) {
  const payload=JSON.stringify(data);
  const signature=createHmac('sha256',process.env.WEBHOOK_SECRET).update(payload).digest('hex');
  return request(app).post(root+'/webhooks/'+provider).set('content-type','application/json').set('x-signature',signature).send(payload);
}
let serverDatabase;
beforeAll(async () => {
  serverDatabase = new URL(process.env.DATABASE_URL || 'postgres://localhost/unknown').pathname;
  if (!serverDatabase.endsWith('_test')) throw new Error('Use a dedicated PostgreSQL database with a name ending in _test');
  process.env.DEMO_MODE='true';
  process.env.LOG_REQUESTS='false';
  process.env.WEBHOOK_SECRET=randomUUID();
  await migrate();
  await seed();
});
afterAll(() => pool.end());

describe('marketplace invariants', () => {
  it('allows one reservation when two customers compete for the final unit', async () => {
    const {sku}=await fixture(1);
    const [first,second]=await Promise.all([customer(),customer()]);
    await Promise.all([add(first,sku),add(second,sku)]);
    const outcomes=await Promise.all([reserve(first),reserve(second)]);
    expect(outcomes.map(result=>result.status).sort()).toEqual([201,409]);
    const {rows:[row]}=await pool.query('SELECT on_hand,reserved FROM inventory WHERE sku_id=$1',[sku]);
    expect(row).toEqual({on_hand:1,reserved:1});
  });
  it('returns the same order when checkout is retried and prevents repeat promotion use', async () => {
    const {sku}=await fixture();
    const buyer=await customer();
    await add(buyer,sku);
    const key=randomUUID();
    const [first,second]=await Promise.all([reserve(buyer,key,'WELCOME10'),reserve(buyer,key,'WELCOME10')]);
    expect(first.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    expect(first.body.total).toBe('4050');
    await add(buyer,sku);
    expect((await reserve(buyer,randomUUID(),'WELCOME10')).status).toBe(409);
  });
  it('rejects forged and mismatched payments and captures valid replays once', async () => {
    const {sku}=await fixture();
    const buyer=await customer();
    const outsider=await customer();
    await add(buyer,sku);
    const {body:order}=await reserve(buyer);
    expect((await post(outsider,'/orders/'+order.id+'/demo-pay',{})).status).toBe(404);
    const event={ eventId:randomUUID(),providerId:'sandbox-'+order.id,orderId:order.id,amount:Number(order.total) };
    expect((await request(app).post(root+'/webhooks/payment').send(event)).status).toBe(401);
    expect((await webhook('payment',{...event,amount:1})).status).toBe(409);
    const replay=await Promise.all([webhook('payment',event),webhook('payment',event),webhook('payment',{...event,eventId:randomUUID()})]);
    expect(replay.every(result=>result.status===200)).toBe(true);
    expect(replay.filter(result=>result.body.status==='paid')).toHaveLength(1);
    const {rows:[row]}=await pool.query('SELECT on_hand,reserved FROM inventory WHERE sku_id=$1',[sku]);
    expect(row).toEqual({on_hand:9,reserved:0});
  });
  it('releases abandoned reservations and rejects late payment', async () => {
    const {sku}=await fixture(1);
    const buyer=await customer();
    await add(buyer,sku);
    const {body:order}=await reserve(buyer);
    await pool.query("UPDATE orders SET expires_at=now()-interval '100 years' WHERE id=$1",[order.id]);
    expect(await expireOrders()).toBe(1);
    expect((await post(buyer,'/orders/'+order.id+'/demo-pay',{})).status).toBe(409);
    await add(buyer,sku);
    expect((await reserve(buyer)).status).toBe(201);
  });
  it('enforces fulfillment transitions and creates one refund despite concurrent approval', async () => {
    const first=await fixture();
    const second=await fixture();
    const buyer=await customer();
    const warehouse=await agent('warehouse');
    const support=await agent('support');
    await add(buyer,first.sku);
    await add(buyer,second.sku);
    const {body:order}=await reserve(buyer);
    expect((await post(buyer,'/orders/'+order.id+'/demo-pay',{})).status).toBe(200);
    const shipping={orderId:order.id,sku:first.sku,eventId:randomUUID()};
    expect((await webhook('shipping',{...shipping,status:'delivered'})).status).toBe(409);
    expect((await webhook('shipping',{...shipping,status:'shipped'})).body.status).toBe('partially_shipped');
    expect((await webhook('shipping',{...shipping,status:'shipped'})).body.duplicate).toBe(true);
    expect((await post(warehouse,'/ops/fulfillment',{...shipping,eventId:randomUUID(),status:'delivered'})).status).toBe(200);
    const returned=await post(buyer,'/orders/'+order.id+'/returns',{sku:first.sku,reason:'Demo return'});
    expect(returned.status).toBe(201);
    const refunds=await Promise.all([post(support,'/ops/returns/'+returned.body.id,{status:'refunded'}),post(support,'/ops/returns/'+returned.body.id,{status:'refunded'})]);
    expect(refunds.every(result=>result.status===200)).toBe(true);
    expect(refunds.filter(result=>result.body.duplicate)).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM refunds WHERE return_id=$1',[returned.body.id])).rowCount).toBe(1);
    expect((await pool.query('SELECT on_hand FROM inventory WHERE sku_id=$1',[first.sku])).rows[0].on_hand).toBe(10);
  });
  it('rejects cross-seller stock changes and non-admin requests', async () => {
    const {sku,vendor}=await fixture();
    const other=await agent('studio');
    const key=randomUUID();
    expect((await post(other,'/seller/stock/'+sku,{key,delta:2})).status).toBe(404);
    expect((await post(vendor,'/seller/stock/'+sku,{key,delta:2})).body.available).toBe(12);
    expect((await post(vendor,'/seller/stock/'+sku,{key,delta:2})).body.duplicate).toBe(true);
    expect((await vendor.get(root+'/admin/dashboard')).status).toBe(403);
    expect((await request(app).get(root+'/catalog?sort=garbage')).status).toBe(400);
  });
  it('revokes old sessions after refresh and logout', async () => {
    const start=await post(request(app),'/session',{email:'admin@marketsphere.test',password:demoPassword});
    expect(start.status).toBe(200);
    const old=start.headers['set-cookie'][0].split(';')[0];
    const refreshed=await request(app).post(root+'/session/refresh').set('cookie',old);
    expect(refreshed.status).toBe(200);
    const current=refreshed.headers['set-cookie'][0].split(';')[0];
    expect((await request(app).get(root+'/session').set('cookie',old)).status).toBe(401);
    expect((await request(app).delete(root+'/session').set('cookie',current)).status).toBe(204);
    expect((await request(app).get(root+'/session').set('cookie',current)).status).toBe(401);
  });
});
