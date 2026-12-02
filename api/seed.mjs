import { transaction } from './db.mjs';
import { hashPassword } from './auth.mjs';
import { addVariant, asset } from './catalog.mjs';

export const demoPassword = 'MarketDemo2026!';
const accounts = {
  customer: ['customer','second'], seller: ['seller','studio'], warehouse: ['warehouse'], support: ['support'], admin: ['admin'],
};
const products = [
  ['seller','Halo Wireless Headphones','Tech',12900,18,'Stone / Bluetooth 5.3','Soft-touch wireless headphones with cushioned ear cups and up to 35 hours of listening.','headphones'],
  ['studio','Forma Ceramic Lamp','Home',8900,12,'Sand / Warm white','A softly sculpted ceramic lamp with a linen shade, designed for a quiet corner.','lamp'],
  ['seller','Ridge Daypack','Outdoors',7400,16,'Olive / 18 L','A weather-resistant everyday pack with a padded laptop sleeve and quick-access pockets.','backpack'],
  ['studio','Atlas Everyday Sneakers','Style',9600,10,'Chalk / EU 42','A low-profile sneaker with a cushioned footbed and a classic rubber outsole.','sneakers'],
  ['studio','Stillness Ceramic Set','Home',4800,14,'Terracotta / Set of 2','Hand-finished stoneware for slow mornings and easy layering.','ceramics'],
  ['seller','Field Note Camera','Tech',15900,7,'Graphite / 35 mm','A compact point-and-shoot film camera with a simple fixed-focus lens.','camera'],
  ['studio','Weekend Canvas Tote','Style',3900,20,'Natural canvas','A durable canvas carryall with a reinforced base and internal pocket.','tote'],
  ['seller','Summit Travel Flask','Outdoors',3200,1,'Forest / 500 ml','A double-wall stainless steel flask that fits neatly into a daypack.','flask'],
];
export async function seed() {
  const names = Object.values(accounts).flat();
  const passwords = process.env.ACCOUNT_PASSWORDS
    ? JSON.parse(process.env.ACCOUNT_PASSWORDS)
    : Object.fromEntries(names.map(name=>[name,demoPassword]));
  if (process.env.SEED_CATALOG === 'true' &&
      (names.some(name=>typeof passwords[name]!=='string'||passwords[name].length<16||passwords[name].length>128) ||
       new Set(names.map(name=>passwords[name])).size!==names.length)) {
    throw new Error('Set distinct private passwords for the assigned accounts.');
  }
  await transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(785694)');
    const ids = {};
    for (const [role,names] of Object.entries(accounts)) {
      for (const name of names) {
        const email = name + '@marketsphere.test';
        const result = await db.query('SELECT id FROM accounts WHERE email=$1',[email]);
        ids[name] = result.rows[0]?.id ?? (await db.query('INSERT INTO accounts(email,password_hash,role) VALUES($1,$2,$3) RETURNING id',
          [email,hashPassword(passwords[name]),role])).rows[0].id;
      }
    }
    const sellers = {};
    for (const [key,name] of [['seller','Northline Supply'],['studio','Studio Common']]) {
      await db.query("INSERT INTO sellers(account_id,name,status) VALUES($1,$2,'active') ON CONFLICT(account_id) DO NOTHING",[ids[key],name]);
      sellers[key] = (await db.query('SELECT id FROM sellers WHERE account_id=$1',[ids[key]])).rows[0].id;
    }
    for (const [seller,name,category,price,stock,variant,description,slug] of products) {
      const code = 'DEMO-' + slug.toUpperCase();
      if ((await db.query('SELECT 1 FROM skus WHERE code=$1',[code])).rowCount) continue;
      const image = '/products/' + slug + '.webp';
      const { rows: [product] } = await db.query('INSERT INTO products(seller_id,name,description,category,image) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [sellers[seller],name,description,category,image || asset(category)]);
      await addVariant(db,product.id,{code,variant,price,stock});
    }
  });
}
