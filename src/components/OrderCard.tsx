'use client';

import Link from 'next/link';
import { Package2, ChevronRight } from 'lucide-react';
import { Order } from '@/lib/db-types';
import { Item } from '@/lib/types';

const STATUS_CONFIG: Record<Order['status'], { label: string; color: string; bg: string }> = {
  pending_payment: { label: 'Pending Payment', color: 'text-amber-600',  bg: 'bg-amber-500/10'  },
  processing:      { label: 'Processing',      color: 'text-blue-400',   bg: 'bg-blue-500/10'   },
  shipped:         { label: 'Shipped',         color: 'text-[#E63946]',  bg: 'bg-[#E63946]/10'    },
  delivered:       { label: 'Delivered',       color: 'text-emerald-400',bg: 'bg-emerald-500/15'},
  completed:        { label: 'Completed',        color: 'text-emerald-400',bg: 'bg-emerald-500/15'},
  refund_requested: { label: 'Refund Requested', color: 'text-amber-600',  bg: 'bg-amber-500/10'},
  refunded:         { label: 'Refunded',         color: 'text-[#AAAAAA]',   bg: 'bg-white/5'  },
  cancelled:       { label: 'Cancelled',       color: 'text-[#AAAAAA]',   bg: 'bg-white/5'  },
};

interface Props {
  order: Order & { item: Item | null };
}

export default function OrderCard({ order }: Props) {
  const cfg = STATUS_CONFIG[order.status];
  const date = new Date(order.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  return (
    <Link href={`/orders/${order.id}`}
      className="flex items-center gap-3 bg-[#161616] rounded-2xl p-3.5 shadow-sm active:scale-[0.99] transition-transform"
    >
      {/* Item thumbnail */}
      <div className="w-16 h-16 rounded-xl bg-white/5 overflow-hidden flex-shrink-0">
        {order.item?.images?.[0] ? (
          <img src={order.item.images[0]} alt={order.item.title} className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Package2 size={24} className="text-white/40" />
          </div>
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <p className="font-bold text-white text-sm truncate">
          {order.item?.title ?? 'Item'}
        </p>
        <p className="text-xs text-[#AAAAAA] mt-0.5">{date}</p>
        <span className={`inline-block mt-1.5 text-xs font-bold px-2.5 py-0.5 rounded-full ${cfg.bg} ${cfg.color}`}>
          {cfg.label}
        </span>
      </div>

      {/* Price + arrow */}
      <div className="flex items-center gap-1 flex-shrink-0">
        <span className="font-black text-white">${order.amount}</span>
        <ChevronRight size={16} className="text-white/40" />
      </div>
    </Link>
  );
}
