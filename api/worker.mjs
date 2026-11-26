import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { expireOrders } from './commerce.mjs';
import { migrate, pool } from './db.mjs';

if (!process.env.REDIS_URL) throw new Error('REDIS_URL is required for the worker');
await migrate();
const connection = new Redis(process.env.REDIS_URL,{maxRetriesPerRequest:null});
const queue = new Queue('reservations',{connection});
await queue.upsertJobScheduler('expiry',{every:15000},{name:'expire',opts:{attempts:3,backoff:{type:'exponential',delay:2000},removeOnComplete:100,removeOnFail:1000}});
const worker = new Worker('reservations',async () => {
  let released = 0;
  while (released < 100 && await expireOrders()) released++;
  return {released};
},{connection});
worker.on('failed',(job,error)=>console.error(JSON.stringify({event:'worker_job_failed',job:job?.id,code:error.code || error.name})));
worker.on('error',error=>console.error(JSON.stringify({event:'worker_error',code:error.code || error.name})));
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async () => {
  await worker.close();
  await queue.close();
  await connection.quit();
  await pool.end();
});
