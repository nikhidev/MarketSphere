'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Storefront } from './storefront';

export default function Page() {
  const [client] = useState(() => new QueryClient({defaultOptions:{queries:{retry:false, staleTime:10000}}}));
  return <QueryClientProvider client={client}><Storefront /></QueryClientProvider>;
}
