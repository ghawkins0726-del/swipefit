'use client';

import { useEffect, useState } from 'react';
import { ShoppingBag, Store } from 'lucide-react';
import Navbar from '@/components/Navbar';
import Logo from '@/components/Logo';
import { useUser } from '@clerk/nextjs';
import OrderCard from '@/components/OrderCard';
import { Order } from '@/lib/db-types';
import { Item } from '@/lib/types';
import ErrorState from '@/components/ErrorState';
import { fetchJson, sendJson, errorMessage } from '@/lib/client/api';

type OrderWithItem = Order & { item: Item | null };

export default function OrdersPage() {
  const { user: clerkUser, isLoaded } = useUser();
  const [tab, setTab] = useState<'buying' | 'selling'>('buying');
  const [buyingOrders, setBuyingOrders] = useState<OrderWithItem[]>([]);
  const [sellingOrders, setSellingOrders] = useState<OrderWithItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!isLoaded || !clerkUser) return;
    setLoading(true);
    setError(false);
    Promise.all([
      fetchJson<OrderWithItem[]>('/api/orders?role=buyer'),
      fetchJson<OrderWithItem[]>('/api/orders?role=seller'),
    ]).then(([buying, selling]) => {
      setBuyingOrders(Array.isArray(buying) ? buying : []);
      setSellingOrders(Array.isArray(selling) ? selling : []);
    }).catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [isLoaded, clerkUser, reloadKey]);

  const orders = tab === 'buying' ? buyingOrders : sellingOrders;

  return (
    <div className="flex flex-col min-h-screen bg-black">
      {/* Header */}
      <div className="bg-[#0A0A0A] pt-12 pb-5 px-5">
        <Logo size={26} href="/feed" className="text-white mb-3" />
        <h1 className="text-white font-black text-2xl">Orders</h1>
        <p className="text-white/70 text-sm mt-0.5">
          {buyingOrders.length} purchased · {sellingOrders.length} sold
        </p>
      </div>

      {/* Tabs */}
      <div className="bg-[#161616] border-b border-[#2a2a2a] flex">
        {([
          { id: 'buying',  icon: <ShoppingBag size={14} />, label: 'Buying',  count: buyingOrders.length  },
          { id: 'selling', icon: <Store size={14} />,       label: 'Selling', count: sellingOrders.length },
        ] as const).map(({ id, icon, label, count }) => (
          <button key={id}
            onClick={() => setTab(id)}
            className={`flex-1 flex items-center justify-center gap-1.5 py-3.5 text-sm font-semibold transition-colors border-b-2 ${
              tab === id ? 'border-[#E63946] text-[#E63946]' : 'border-transparent text-[#AAAAAA]'
            }`}
          >
            {icon}
            {label}
            {count > 0 && (
              <span className={`text-xs rounded-full px-1.5 font-bold ${tab === id ? 'bg-[#E63946]/10 text-[#E63946]' : 'bg-[#1c1c1c] text-[#AAAAAA]'}`}>
                {count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* List */}
      <div className="flex-1 px-4 pt-4 pb-24 space-y-2.5">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-8 h-8 border-[3px] border-[#E63946] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : error ? (
          <ErrorState message="Couldn't load your orders." onRetry={() => setReloadKey(k => k + 1)} />
        ) : orders.length === 0 ? (
          <div className="text-center py-16">
            {tab === 'buying' ? (
              <>
                <ShoppingBag size={40} className="text-[#3a3a3a] mx-auto mb-3" />
                <p className="text-white font-semibold mb-1">No purchases yet</p>
                <p className="text-[#AAAAAA] text-sm">Items you buy will appear here</p>
              </>
            ) : (
              <>
                <Store size={40} className="text-[#3a3a3a] mx-auto mb-3" />
                <p className="text-white font-semibold mb-1">No sales yet</p>
                <p className="text-[#AAAAAA] text-sm">Items you sell will appear here</p>
              </>
            )}
          </div>
        ) : (
          orders.map(order => <OrderCard key={order.id} order={order} />)
        )}
      </div>

      <Navbar />
    </div>
  );
}
