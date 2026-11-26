'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, CircleHelp, Globe2, PackageCheck, Search, ShoppingBag, Sparkles, Store, UserRound, X } from 'lucide-react';
import { FormEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';
import { z } from 'zod';
import { api, CartItem, categories, money, Order, Product, send, Session } from './client';
import { Workspace } from './workspace';

const emailSchema = z.email();
const hero = '/products/headphones.webp';

function Panel({title, close, children}: {title:string;close:()=>void;children:ReactNode}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { dialog.current?.showModal(); },[]);
  return <dialog ref={dialog} aria-labelledby={titleId} className="panel" onCancel={event=>{event.preventDefault();close();}}>
    <div className="panel-head"><h2 id={titleId}>{title}</h2><button aria-label="Close dialog" className="icon" onClick={close}><X size={21}/></button></div>
    {children}
  </dialog>;
}

function ProductImage({image, name}: {image:string;name:string}) {
  return <img src={image} alt={name} loading="lazy" onError={event=>{
    const image = event.currentTarget;
    if (!image.src.endsWith(hero)) image.src=hero;
  }}/>;
}

export function Storefront() {
  const cache = useQueryClient();
  const [drawer,setDrawer] = useState<'cart'|'signin'|'orders'|'workspace'|null>(null);
  const [productId,setProductId] = useState<string|null>(null);
  const [selected,setSelected] = useState('');
  const [mode,setMode] = useState<'login'|'create'>('login');
  const [search,setSearch] = useState('');
  const [q,setQ] = useState('');
  const [category,setCategory] = useState('');
  const [sort,setSort] = useState('featured');
  const [page,setPage] = useState(1);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [checkoutKey,setCheckoutKey] = useState<string|null>(null);
  const [checkoutDetails,setCheckoutDetails] = useState('');
  const [returnFor,setReturnFor] = useState<{order:string;sku:string}|null>(null);
  const session = useQuery({queryKey:['session'],queryFn:()=>api<Session>('/session')}).data;
  const cart = useQuery({queryKey:['cart',session?.id],queryFn:()=>api<CartItem[]>('/cart'),enabled:session?.role==='customer'});
  const orders = useQuery({queryKey:['orders',session?.id],queryFn:()=>api<Order[]>('/orders'),enabled:drawer==='orders' && session?.role==='customer'});
  const query = new URLSearchParams({page:String(page),sort,...(q?{q}:{}),...(category?{category}:{})});
  const catalog = useQuery({queryKey:['catalog',q,category,sort,page],queryFn:()=>api<{items:Product[];hasMore:boolean}>('/catalog?'+query)});
  const details = useQuery({queryKey:['product',productId],queryFn:()=>api<Product>('/catalog/'+productId),enabled:!!productId});
  const variant = details.data?.variants.find(item=>item.id===selected) || details.data?.variants[0];
  const count = (cart.data || []).reduce((sum,item)=>sum+item.quantity,0);

  function open(next: typeof drawer) {
    setProductId(null);
    setError('');
    setReturnFor(null);
    setDrawer(next);
  }
  async function act(work:()=>Promise<void>) {
    if (busy) return;
    setError('');
    setBusy(true);
    try { await work(); } catch (error) { setError((error as Error).message); }
    finally {setBusy(false);}
  }
  function refresh() { return cache.invalidateQueries(); }
  function choose(category:string) { setCategory(category); setPage(1); }
  function browse() { document.getElementById('collection')?.scrollIntoView({behavior:'smooth'}); }
  function showProduct(id:string) { open(null); setSelected(''); setProductId(id); }
  async function change(sku:string,quantity:number) {
    await api('/cart/'+sku,send('PUT',{quantity}));
    await refresh();
  }
  function signin(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void act(async()=>{
      const email = emailSchema.parse(values.get('email'));
      const result = await api<Session>(mode==='create'?'/accounts':'/session',send('POST',{email,password:values.get('password')}));
      await cache.cancelQueries();
      cache.removeQueries({predicate:query=>['orders','cart','ops','seller'].includes(String(query.queryKey[0]))});
      cache.setQueryData(['session'],result);
      open(null); setNotice('Signed in as '+result.email);
    });
  }
  function checkout(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body={address:form.get('address'),code:form.get('code')};
    const fingerprint=JSON.stringify(body);
    const key=fingerprint===checkoutDetails && checkoutKey ? checkoutKey : crypto.randomUUID();
    setCheckoutKey(key); setCheckoutDetails(fingerprint);
    void act(async()=>{
      await api('/checkout',{...send('POST',body),headers:{'Idempotency-Key':key}});
      setCheckoutKey(null); await refresh(); open('orders'); setNotice('Stock reserved for 15 minutes.');
    });
  }

  return <>
    <div className="announcement"><Sparkles size={13}/> Explore products from independent sellers</div>
    <header className="site-header wrap">
      <a className="brand" href="/" aria-label="MarketSphere home"><span className="brand-icon"><Globe2 size={24}/></span>Market<span>Sphere</span></a>
      <nav aria-label="Main navigation"><button onClick={()=>{choose('');browse();}}>Discover</button><button onClick={browse}>Categories</button><button onClick={()=>open(session?'workspace':'signin')}>Seller hub <ArrowUpRight size={13}/></button></nav>
      <div className="header-tools">
        <button className="icon" aria-label="Search" onClick={()=>{browse();document.getElementById('search')?.focus({preventScroll:true});}}><Search size={20}/></button>
        <button className="icon" aria-label="Account" onClick={()=>open(session?(session.role==='customer'?'orders':'workspace'):'signin')}><UserRound size={20}/></button>
        <button className="bag" aria-label={`Shopping bag, ${count} items`} onClick={()=>open(session?.role==='customer'?'cart':'signin')}><ShoppingBag size={19}/><span>{count}</span></button>
      </div>
    </header>
    <main className="wrap">
      <section className="hero">
        <div className="hero-copy"><div className="eyebrow"><span/> THE INDEPENDENT MARKETPLACE</div>
          <h1>Good finds.<br/><em>Better living.</em></h1>
          <p>Thoughtfully made goods for the way you live, from independent brands worth getting to know.</p>
          <button className="primary hero-button" onClick={browse}>Explore marketplace <ArrowRight size={17}/></button>
        </div>
        <div className="hero-image" role="img" aria-label="Cream wireless headphones in an olive studio"/>
        <button className="hero-link" onClick={()=>{const item=catalog.data?.items.find(item=>item.name==='Halo Wireless Headphones');if(item)showProduct(item.id);else browse();}}>The Halo Collection <ArrowUpRight size={15}/></button>
      </section>
      <div className="benefits"><span><Store size={19}/> Independent sellers</span><span><PackageCheck size={19}/> Track every order</span><span><CircleHelp size={19}/> Marketplace support</span></div>
      <section id="collection" className="collection">
        <div className="section-head"><div><div className="eyebrow"><span/> THE MARKET EDIT</div><h2>Explore the collection</h2></div>
          <form className="search" onSubmit={event=>{event.preventDefault();setQ(search.trim());setPage(1);}}>
            <button aria-label="Submit search"><Search size={18}/></button><input id="search" aria-label="Search products" placeholder="Search products" value={search} onChange={event=>{setSearch(event.target.value);if(!event.target.value){setQ('');setPage(1);}}}/>
          </form>
        </div>
        <div className="filters">
          <div className="chips">{['',...categories].map(item=><button className={category===item?'active':''} key={item} aria-pressed={category===item} onClick={()=>choose(item)}>{item || 'All products'}</button>)}</div>
          <label>Sort by <select aria-label="Sort products" value={sort} onChange={event=>{setSort(event.target.value);setPage(1);}}><option value="featured">Featured</option><option value="price-low">Price ascending</option><option value="price-high">Price descending</option></select></label>
        </div>
        {catalog.isPending && <p role="status">Loading the collection…</p>}
        {catalog.isError && <p role="alert">{catalog.error.message} <button className="secondary" onClick={()=>catalog.refetch()}>Try again</button></p>}
        {catalog.data && !catalog.data.items.length && <p>No products match these filters.</p>}
        <div className="products">{catalog.data?.items.map(item=><button className="product" key={item.id} onClick={()=>showProduct(item.id)}>
          <div className="product-photo"><ProductImage image={item.image} name={item.name}/><span>{item.category}</span><ArrowUpRight size={19}/></div>
          <div className="product-meta"><span>{item.seller}</span><strong>{item.name}</strong><b>{money(item.variants[0].price)}</b></div>
        </button>)}</div>
        {(page>1 || catalog.data?.hasMore) && <div className="pagination"><button className="secondary" disabled={page===1} onClick={()=>setPage(page-1)}><ArrowLeft size={15}/> Previous</button><span>Page {page}</span><button className="secondary" disabled={!catalog.data?.hasMore} onClick={()=>setPage(page+1)}>Next <ArrowRight size={15}/></button></div>}
      </section>
    </main>
    <footer><div className="wrap"><span className="brand"><Globe2 size={22}/> MarketSphere</span><span>Independent commerce, all in one place.</span><button className="secondary" onClick={()=>window.scrollTo({top:0,behavior:'smooth'})}>Back to top <ArrowDown size={14} className="rotate"/></button></div></footer>
    {notice && <div className="toast" role="status">{notice}<button className="icon" aria-label="Dismiss message" onClick={()=>setNotice('')}><X size={16}/></button></div>}

    {productId && <Panel title={details.data?.name || 'Product details'} close={()=>open(null)}>
      {details.isPending && <p>Loading product…</p>}{details.isError && <p role="alert">{details.error.message}</p>}
      {details.data && variant && <>
        <div className="detail-photo"><ProductImage image={details.data.image} name={details.data.name}/></div>
        <p className="muted">{details.data.seller} · {details.data.category}</p><p>{details.data.description}</p>
        <label>Variant<select value={variant.id} onChange={event=>setSelected(event.target.value)}>{details.data.variants.map(item=><option key={item.id} value={item.id}>{item.variant}</option>)}</select></label>
        <div className="spread"><strong>{money(variant.price)}</strong><span>{variant.available ? variant.available+' available' : 'Sold out'}</span></div>
        <button className="primary" disabled={!variant.available || busy} onClick={()=>{
          if (session?.role!=='customer') {open('signin');setNotice('Sign in with a customer account to shop.');return;}
          void act(async()=>{await change(variant.id,(cart.data?.find(item=>item.sku===variant.id)?.quantity || 0)+1);open('cart');});
        }}><ShoppingBag size={17}/> Add to bag</button>
        <h3>Customer reviews</h3>{details.data.reviews?.length ? details.data.reviews.map((review,index)=><p key={index}><strong>{review.rating}/5</strong> · {review.body}</p>) : <p className="muted">No reviews yet.</p>}
        {session?.role==='customer' && <form className="review" onSubmit={event=>{event.preventDefault();const form=event.currentTarget;const values=new FormData(form);void act(async()=>{await api('/catalog/'+productId+'/review',send('PUT',{rating:Number(values.get('rating')),body:values.get('body')}));form.reset();await refresh();});}}>
          <label>Rating<select name="rating">{[5,4,3,2,1].map(value=><option key={value}>{value}</option>)}</select></label>
          <label>Review<textarea name="body" minLength={2} maxLength={600} required/></label><button className="secondary" disabled={busy}>Submit review</button>
        </form>}
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </Panel>}
    {drawer==='signin' && <Panel title={mode==='create'?'Create an account':'Sign in'} close={()=>open(null)}>
      <form onSubmit={signin}>
        <label>Email<input key={mode+'email'} name="email" type="email" autoComplete="email" defaultValue="" required/></label>
        <label>Password<input key={mode+'password'} name="password" type="password" autoComplete={mode==='create'?'new-password':'current-password'} minLength={10} maxLength={128} required/></label>
        <button className="primary" disabled={busy}>{mode==='create'?'Create account':'Sign in'}</button>
      </form>
      <button className="text-button" onClick={()=>setMode(mode==='login'?'create':'login')}>{mode==='login'?'Create a customer account':'Already registered? Sign in'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </Panel>}
    {drawer==='cart' && <Panel title="Shopping bag" close={()=>open(null)}>
      {cart.isError && <p role="alert">{cart.error.message}</p>}
      {cart.isPending && <p>Loading your bag…</p>}
      {cart.data?.length===0 && <p>Your bag is empty.</p>}
      {cart.data?.map(item=><div className="line" key={item.sku}><div><strong>{item.name}</strong><small>{item.variant} · {money(item.price)}</small></div><div className="stepper">
        <button className="secondary" aria-label={`Remove one ${item.name}`} disabled={busy} onClick={()=>void act(()=>change(item.sku,item.quantity-1))}>−</button>
        <span>{item.quantity}</span><button className="secondary" aria-label={`Add one ${item.name}`} disabled={busy || item.quantity===20} onClick={()=>void act(()=>change(item.sku,item.quantity+1))}>+</button>
      </div></div>)}
      {!!cart.data?.length && <form onSubmit={checkout}>
        <div className="spread"><strong>Subtotal</strong><strong>{money(cart.data.reduce((sum,item)=>sum+item.quantity*item.price,0))}</strong></div>
        <label>Shipping address<textarea name="address" required minLength={10} maxLength={280} placeholder="Street, city, region and postal code"/></label>
        <label>Promotion code<input name="code" maxLength={25} placeholder="Optional"/></label>
        <button className="primary" disabled={busy}>Reserve and continue <ArrowRight size={17}/></button>
      </form>}
      {error && <p className="error" role="alert">{error}</p>}
    </Panel>}
    {drawer==='orders' && session && <Panel title="Your orders" close={()=>open(null)}>
      <p className="muted">{session.email}</p><button className="secondary" onClick={()=>open('workspace')}>Account settings</button>
      {orders.isPending && <p>Loading orders…</p>}{orders.isError && <p role="alert">{orders.error.message}</p>}
      {orders.data?.length===0 && <p>No orders placed yet.</p>}
      {orders.data?.map(order=><article key={order.id} className="order">
        <div className="spread"><strong>Order {order.id.slice(0,8)}</strong><span className="tag">{order.status.replaceAll('_',' ')}</span></div>
        <small>{new Date(order.created_at).toLocaleString()} · {money(order.total)}</small>
        {order.items.map(item=><div className="line" key={item.sku}><span>{item.quantity} × {item.name}</span><span>{item.returnStatus || item.shipment || 'Awaiting fulfillment'}</span>
          {item.shipment==='delivered' && !item.returnStatus && <button className="secondary" onClick={()=>setReturnFor({order:order.id,sku:item.sku})}>Request return</button>}
        </div>)}
        {returnFor?.order===order.id && <form onSubmit={event=>{event.preventDefault();const values=new FormData(event.currentTarget);const target=returnFor;void act(async()=>{await api('/orders/'+target.order+'/returns',send('POST',{sku:target.sku,reason:values.get('reason')}));setReturnFor(null);await refresh();});}}>
          <label>Return reason<textarea name="reason" required minLength={2} maxLength={500}/></label><button className="secondary" disabled={busy}>Submit return</button>
        </form>}
        {order.status==='reserved' && <button className="primary" disabled={busy} onClick={()=>void act(async()=>{await api('/orders/'+order.id+'/demo-pay',send('POST',{}));await refresh();setNotice('Sandbox payment confirmed.');})}>Pay {money(order.total)} in sandbox</button>}
      </article>)}
      {error && <p className="error" role="alert">{error}</p>}
    </Panel>}
    {drawer==='workspace' && session && <Panel title={session.role==='customer'?'Account':`${session.role[0].toUpperCase()}${session.role.slice(1)} workspace`} close={()=>open(null)}>
      <p className="muted">{session.email}</p>
      <button className="secondary" disabled={busy} onClick={()=>void act(async()=>{await api('/session',{method:'DELETE'});await cache.cancelQueries();cache.clear();open(null);setNotice('Signed out.');})}>Sign out</button>
      <Workspace session={session} refresh={refresh}/>
      {error && <p className="error" role="alert">{error}</p>}
    </Panel>}
  </>;
}
