import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, categories, money, send, Session } from './client';

type Listing = { id:string;sku:string;name:string;code:string;variant:string;price:number;on_hand:number;reserved:number;active:boolean };
type Seller = { id:string;name:string;status:string;commission_bps:number };
type Dashboard = { profile:Seller;listings:Listing[];settlement:{sales:string;commission:string;payable:string} };
type Admin = { sellers:Seller[];totals:{orders:number;reserved:number;volume:string} };
type Fulfillment = { orderId:string;sku:string;name:string;quantity:number;shipment:null|'shipped' };
type Return = { id:string;name:string;reason:string;net:string };
type Props={session:Session;refresh:()=>Promise<unknown>};

export function Workspace({session,refresh}:Props) {
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const seller=useQuery({queryKey:['seller',session.id],queryFn:()=>api<Dashboard>('/seller/dashboard'),enabled:session.role==='seller'});
  const admin=useQuery({queryKey:['ops','admin',session.id],queryFn:()=>api<Admin>('/admin/dashboard'),enabled:session.role==='admin'});
  const fulfillment=useQuery({queryKey:['ops','fulfillment',session.id],queryFn:()=>api<Fulfillment[]>('/ops/fulfillment'),enabled:['warehouse','admin'].includes(session.role)});
  const returns=useQuery({queryKey:['ops','returns',session.id],queryFn:()=>api<Return[]>('/ops/returns'),enabled:['support','admin'].includes(session.role)});
  async function change(path:string,method:string,body:unknown,done?:()=>void) {
    setPending(true);setError('');
    try {await api(path,send(method,body));done?.();await refresh();} catch(error){setError((error as Error).message);}
    finally {setPending(false);}
  }
  const issue=error || seller.error?.message || admin.error?.message || fulfillment.error?.message || returns.error?.message;
  return <>
    {session.role==='customer' && <form onSubmit={event=>{event.preventDefault();void change('/seller/apply','POST',{name:new FormData(event.currentTarget).get('name')});}}>
      <h3>Apply to sell</h3><p>Your account switches to a seller account when you apply.</p><label>Shop name<input name="name" minLength={2} maxLength={80} required/></label>
      <button className="primary" disabled={pending}>Submit application</button>
    </form>}
    {seller.data && <>
      <h3>{seller.data.profile.name}</h3><p className="muted">Status: {seller.data.profile.status} · Commission: {seller.data.profile.commission_bps/100}%</p>
      {seller.data.profile.status==='pending' && <p>A marketplace administrator needs to approve your application before you can add products.</p>}
      <div className="tiles"><div>Delivered sales<strong>{money(seller.data.settlement.sales)}</strong></div><div>Commission<strong>{money(seller.data.settlement.commission)}</strong></div><div>Payable balance<strong>{money(seller.data.settlement.payable)}</strong></div></div>
      {seller.data.profile.status==='active' && <details><summary>Add a product</summary><form onSubmit={event=>{
        event.preventDefault();const form=event.currentTarget;const data=new FormData(form);
        void change('/seller/products','POST',{...Object.fromEntries(data),price:Math.round(Number(data.get('price'))*100),stock:Number(data.get('stock'))},()=>form.reset());
      }}>
        <label>Product name<input name="name" required minLength={2} maxLength={100}/></label>
        <label>Description<textarea name="description" required minLength={8} maxLength={1000}/></label>
        <label>Category<select name="category">{categories.map(value=><option key={value}>{value}</option>)}</select></label>
        <div className="pair"><label>SKU code<input name="code" required minLength={3} maxLength={40}/></label><label>Variant<input name="variant" required maxLength={60}/></label></div>
        <div className="pair"><label>Price (USD)<input name="price" type="number" required min=".01" max="100000" step=".01"/></label><label>Starting stock<input name="stock" type="number" required min="0" max="1000000"/></label></div>
        <button className="primary" disabled={pending}>Save product</button>
      </form></details>}
      <h3>Catalog and inventory</h3>
      {!seller.data.listings.length && <p>No listings yet.</p>}
      {seller.data.listings.map(item=><article className="order" key={item.sku}>
        <div className="spread"><strong>{item.name}</strong><span className="tag">{item.active?'Listed':'Hidden'}</span></div>
        <small>{item.code} · {item.variant} · {money(item.price)} · {item.on_hand-item.reserved} available · {item.reserved} reserved</small>
        {seller.data?.profile.status==='active' && <>
          <form className="inline" onSubmit={event=>{event.preventDefault();const form=event.currentTarget;void change('/seller/stock/'+item.sku,'POST',{delta:Number(new FormData(form).get('delta')),key:crypto.randomUUID()},()=>form.reset());}}>
            <label>Stock adjustment<input name="delta" type="number" placeholder="+ or − units" required min="-1000000" max="1000000"/></label><button className="secondary" disabled={pending}>Update</button>
          </form>
          <button className="secondary" disabled={pending} onClick={()=>void change('/seller/products/'+item.id,'PATCH',{active:!item.active})}>{item.active?'Hide listing':'Publish listing'}</button>
        </>}
      </article>)}
    </>}
    {admin.data && <>
      <h3>Marketplace performance</h3>
      <div className="tiles"><div>Orders<strong>{admin.data.totals.orders}</strong></div><div>Active reservations<strong>{admin.data.totals.reserved}</strong></div><div>Paid volume<strong>{money(admin.data.totals.volume)}</strong></div></div>
      <h3>Sellers</h3>
      {admin.data.sellers.map(seller=><form className="order" key={seller.id+seller.status+seller.commission_bps} onSubmit={event=>{event.preventDefault();const values=new FormData(event.currentTarget);void change('/admin/sellers/'+seller.id,'PATCH',{status:values.get('status'),commission:Math.round(Number(values.get('commission'))*100)});}}>
        <strong>{seller.name}</strong><div className="pair"><label>Status<select name="status" defaultValue={seller.status}><option>pending</option><option>active</option><option>suspended</option></select></label><label>Commission %<input name="commission" type="number" min="0" max="100" step=".01" defaultValue={seller.commission_bps/100} required/></label></div>
        <button className="secondary" disabled={pending}>Update seller</button></form>)}
    </>}
    {fulfillment.data && <><h3>Fulfillment queue</h3>{!fulfillment.data.length && <p>No lines awaiting fulfillment.</p>}
      {fulfillment.data.map(item=><div className="line" key={item.orderId+item.sku}><div><strong>{item.name}</strong><small>{item.quantity} units · {item.orderId.slice(0,8)} · {item.shipment||'Ready to ship'}</small></div>
        <button className="secondary" disabled={pending} onClick={()=>void change('/ops/fulfillment','POST',{orderId:item.orderId,sku:item.sku,status:item.shipment?'delivered':'shipped',eventId:crypto.randomUUID()})}>{item.shipment?'Mark delivered':'Mark shipped'}</button></div>)}</>}
    {returns.data && <><h3>Return requests</h3>{!returns.data.length && <p>No open returns.</p>}
      {returns.data.map(item=><div className="order" key={item.id}><div className="spread"><strong>{item.name}</strong><span>{money(item.net)}</span></div><p>{item.reason}</p><div className="pair">
        <button className="primary" disabled={pending} onClick={()=>void change('/ops/returns/'+item.id,'POST',{status:'refunded'})}>Approve refund</button>
        <button className="secondary" disabled={pending} onClick={()=>void change('/ops/returns/'+item.id,'POST',{status:'rejected'})}>Reject return</button></div></div>)}</>}
    {issue && <div>
      <p role="alert" className="error">{issue}</p>
      {!error && <button className="secondary" onClick={()=>void refresh()}>Retry dashboard</button>}
    </div>}
  </>;
}
