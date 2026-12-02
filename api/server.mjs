import { createApp } from './app.mjs';
import { migrate, pool } from './db.mjs';
import { seed } from './seed.mjs';
import { expireOrders } from './commerce.mjs';

await migrate();
if (process.env.DEMO_MODE === 'true' || process.env.SEED_CATALOG === 'true') await seed();
const interval = !process.env.REDIS_URL && setInterval(async () => {
  try { for (let i=0;i<25 && await expireOrders();i++) { /* drain a bounded batch */ } }
  catch (error) { console.error(JSON.stringify({event:'reservation_expiry_failed',code:error.code || error.name})); }
},15000);
const server = createApp().listen(process.env.API_PORT || 4000, process.env.API_HOST || '127.0.0.1', () => {
  console.info(JSON.stringify({event:'api_listening',port:process.env.API_PORT || 4000}));
});
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => {
  if (interval) clearInterval(interval);
  server.close(() => pool.end());
});
