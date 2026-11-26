export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api/v1' + path,{
    ...options, headers:{ 'Content-Type':'application/json', ...options.headers },
  });
  if (response.status===204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'The marketplace service is temporarily unavailable.');
  return data as T;
}
export const send = (method: string, body: unknown) => ({ method, body:JSON.stringify(body) });
export const money = (cents: number | string) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(cents)/100);
export type Session = { id:string; email:string; role:'customer'|'seller'|'admin'|'warehouse'|'support' };
export type Variant = { id:string; code:string; variant:string; price:number; available:number };
export type Product = { id:string; name:string; description:string; category:string; image:string; seller:string; variants:Variant[]; reviews?:{ rating:number; body:string }[] };
export type CartItem = { sku:string; quantity:number; name:string; variant:string; price:number; image:string };
export type Order = { id:string; status:string; total:string; created_at:string; items:{ sku:string; name:string; quantity:number; shipment:string|null; returnStatus:string|null }[] };
export const categories = ['Home','Tech','Style','Outdoors'];
