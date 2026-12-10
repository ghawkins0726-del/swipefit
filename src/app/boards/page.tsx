'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Plus, Trash2, X } from 'lucide-react';
import Navbar from '@/components/Navbar';
import { Item } from '@/lib/types';
import ErrorState from '@/components/ErrorState';
import { fetchJson, sendJson, errorMessage } from '@/lib/client/api';

interface Collection {
  id: string; name: string; emoji: string;
  createdAt: number; itemCount: number; previewImages: string[];
}

export default function BoardsPage() {
  const router = useRouter();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [boardLoading, setBoardLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [newName, setNewName] = useState('');
  const [showNew, setShowNew] = useState(false);

  // Board detail view
  const [activeBoard, setActiveBoard] = useState<Collection | null>(null);
  const [boardItems, setBoardItems] = useState<Item[]>([]);

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    fetchJson<Collection[]>('/api/collections')
      .then(d => setCollections(Array.isArray(d) ? d : []))
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [reloadKey]);

  const openBoard = async (col: Collection) => {
    setActiveBoard(col);
    setBoardItems([]);
    setBoardLoading(true);
    setActionError('');
    try {
      const items = await fetchJson<Item[]>(`/api/collections/${col.id}`);
      setBoardItems(Array.isArray(items) ? items : []);
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't load this board."));
    } finally {
      setBoardLoading(false);
    }
  };

  const createBoard = async () => {
    if (!newName.trim()) return;
    setActionError('');
    try {
      const col = await sendJson<Collection>('/api/collections', 'POST', { name: newName.trim(), emoji: '📌' });
      setCollections(prev => [{ ...col, previewImages: col.previewImages ?? [], itemCount: col.itemCount ?? 0 }, ...prev]);
      setNewName('');
      setShowNew(false);
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't create the board."));
    }
  };

  const deleteBoard = async (id: string) => {
    if (!window.confirm('Delete this board?')) return;
    setActionError('');
    try {
      await sendJson(`/api/collections/${id}`, 'DELETE');
      setCollections(prev => prev.filter(c => c.id !== id));
      if (activeBoard?.id === id) setActiveBoard(null);
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't delete the board."));
    }
  };

  const removeFromBoard = async (itemId: string) => {
    if (!activeBoard) return;
    setActionError('');
    try {
      await sendJson(`/api/collections/${activeBoard.id}/items`, 'DELETE', { itemId });
      setBoardItems(prev => prev.filter(i => i.id !== itemId));
      setCollections(prev => prev.map(c =>
        c.id === activeBoard.id ? { ...c, itemCount: Math.max(0, c.itemCount - 1) } : c
      ));
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't remove that item."));
    }
  };

  // Board detail view
  if (activeBoard) {
    return (
      <div className="flex flex-col min-h-screen bg-black">
        <div className="pt-14 pb-3 px-4 flex items-center gap-3 border-b border-[#2a2a2a]">
          <button onClick={() => setActiveBoard(null)} className="w-9 h-9 flex items-center justify-center">
            <ArrowLeft size={22} className="text-white" />
          </button>
          <span className="text-xl mr-1">{activeBoard.emoji}</span>
          <h1 className="font-black text-[18px] text-white flex-1">{activeBoard.name}</h1>
          <button onClick={() => deleteBoard(activeBoard.id)} className="w-9 h-9 flex items-center justify-center">
            <Trash2 size={18} className="text-[#AAAAAA]" />
          </button>
        </div>

        <div className="flex-1 pb-24">
          {actionError && <p role="alert" className="px-4 pt-3 text-sm font-semibold text-[#FF6B6B]">{actionError}</p>}
          {boardLoading ? (
            <div className="flex items-center justify-center py-20">
              <div className="w-8 h-8 border-2 border-[#E63946] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : boardItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 px-8 text-center">
              <div className="text-4xl mb-3">{activeBoard.emoji}</div>
              <p className="font-bold text-white">Board is empty</p>
              <p className="text-[#AAAAAA] text-sm mt-1">Save items from the feed using the bookmark button</p>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-[1px]">
              {boardItems.map(item => (
                <div key={item.id} className="relative aspect-[3/4] bg-[#262626] overflow-hidden">
                  <Link href={`/item/${item.id}`}>
                    {item.images?.[0] && (
                      <img src={item.images[0]} alt={item.title} className="w-full h-full object-cover" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
                    <div className="absolute bottom-1.5 left-1.5">
                      <span className="text-white font-black text-[12px] drop-shadow">${item.price}</span>
                    </div>
                  </Link>
                  <button
                    onClick={() => removeFromBoard(item.id)}
                    className="absolute top-1.5 right-1.5 w-6 h-6 bg-black/60 rounded-full flex items-center justify-center"
                  >
                    <X size={10} className="text-white" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <Navbar />
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen bg-black">
      {/* Header */}
      <div className="pt-14 pb-3 px-4 flex items-center justify-between border-b border-[#2a2a2a]">
        <div className="flex items-center gap-3">
          <button onClick={() => router.back()} className="w-9 h-9 flex items-center justify-center">
            <ArrowLeft size={22} className="text-white" />
          </button>
          <h1 className="font-black text-[20px] text-white">My Boards</h1>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="w-9 h-9 flex items-center justify-center bg-[#E63946] rounded-full"
        >
          <Plus size={18} className="text-white" />
        </button>
      </div>

      {/* New board form */}
      {showNew && (
        <div className="px-4 py-3 border-b border-[#2a2a2a] flex gap-2">
          <input
            autoFocus
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && createBoard()}
            placeholder="Board name..."
            className="flex-1 bg-[#1c1c1c] rounded-xl px-3 py-2.5 text-sm font-medium text-white outline-none placeholder:text-[#AAAAAA]"
          />
          <button onClick={createBoard} className="px-4 py-2.5 bg-[#E63946] rounded-xl text-white font-bold text-sm">
            Create
          </button>
          <button onClick={() => { setShowNew(false); setNewName(''); }}>
            <X size={20} className="text-[#AAAAAA]" />
          </button>
        </div>
      )}

      {/* Boards grid */}
      <div className="flex-1 pb-24 p-4">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="w-8 h-8 border-2 border-[#E63946] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : loadError ? (
          <ErrorState message="Couldn't load your boards." onRetry={() => setReloadKey(k => k + 1)} />
        ) : collections.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="text-5xl mb-4">📌</div>
            <p className="font-black text-white text-lg mb-1">No boards yet</p>
            <p className="text-[#AAAAAA] text-sm mb-6">Create a board and save items as you swipe</p>
            <button onClick={() => setShowNew(true)}
              className="bg-[#E63946] text-white px-5 py-2.5 rounded-full font-bold text-sm">
              Create board
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {collections.map(col => (
              <button key={col.id} onClick={() => openBoard(col)}
                className="bg-[#1c1c1c] rounded-2xl overflow-hidden text-left active:opacity-80 transition-opacity">
                {/* Preview grid */}
                <div className="aspect-square grid grid-cols-2 gap-[1px] bg-white/15">
                  {[0, 1, 2, 3].map(i => (
                    <div key={i} className="bg-[#1c1c1c] overflow-hidden">
                      {col.previewImages[i] && (
                        <img src={col.previewImages[i]} alt="" className="w-full h-full object-cover" />
                      )}
                    </div>
                  ))}
                </div>
                <div className="px-3 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-base">{col.emoji}</span>
                    <span className="font-bold text-white text-[13px] truncate">{col.name}</span>
                  </div>
                  <p className="text-[#AAAAAA] text-[11px] mt-0.5">{col.itemCount} item{col.itemCount !== 1 ? 's' : ''}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <Navbar />
    </div>
  );
}
