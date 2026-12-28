import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck, MessageCircle, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { formatDateTimeIst } from '@/lib/money';
import { WhatsAppSimulatedPanel } from './WhatsAppSimulatedPanel';
import type { NotificationItem } from '@/types/database';

export function NotificationBell() {
  const { user, profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'in_app' | 'whatsapp'>('in_app');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('recipient_profile_id', user.id)
      .order('created_at', { ascending: false })
      .limit(30);
    if (data) setItems(data as NotificationItem[]);
  }, [user]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`notifications:${user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_profile_id=eq.${user.id}`,
        },
        () => {
          fetchNotifications();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, fetchNotifications]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const inAppItems = items.filter((i) => i.channel === 'in_app');
  const whatsappItems = items.filter((i) => i.channel === 'whatsapp_simulated');
  const unreadCount = inAppItems.filter((i) => !i.read_at).length;

  async function markAllRead() {
    if (!user || unreadCount === 0) return;
    await supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('recipient_profile_id', user.id)
      .eq('channel', 'in_app')
      .is('read_at', null);
    fetchNotifications();
  }

  async function markOneRead(id: string) {
    await supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('id', id)
      .is('read_at', null);
    fetchNotifications();
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications (${unreadCount} unread)`}
        className="relative p-2 rounded-[8px] border border-[#C9D2DC] bg-white text-[#252D38] hover:bg-[#F0F3F6] cursor-pointer"
      >
        <Bell className="w-4 h-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#AD3B24] text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[320px] sm:w-[370px] bg-white border border-[#C9D2DC] rounded-[12px] shadow-lg z-50 p-3">
          <div className="flex items-center justify-between pb-2 border-b border-[#C9D2DC]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTab('in_app')}
                className={`px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer ${
                  tab === 'in_app' ? 'bg-[#FCE5DE] text-[#AD3B24]' : 'text-[#4F5C6A] hover:bg-[#F0F3F6]'
                }`}
              >
                In-app ({unreadCount})
              </button>
              {profile?.role !== 'shopkeeper' && (
                <button
                  type="button"
                  onClick={() => setTab('whatsapp')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer ${
                    tab === 'whatsapp' ? 'bg-[#ECFDF3] text-[#065F46]' : 'text-[#4F5C6A] hover:bg-[#F0F3F6]'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  WhatsApp (sim)
                </button>
              )}
            </div>

            <div className="flex items-center gap-1">
              {tab === 'in_app' && unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="text-[11px] font-medium text-[#AD3B24] hover:underline px-1.5 py-1 cursor-pointer inline-flex items-center gap-1"
                >
                  <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Read all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="p-1 text-[#4F5C6A] hover:text-[#252D38] cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="mt-2.5">
            {tab === 'whatsapp' ? (
              <WhatsAppSimulatedPanel messages={whatsappItems} onNavigate={() => setOpen(false)} />
            ) : inAppItems.length === 0 ? (
              <p className="text-xs text-[#4F5C6A] py-6 text-center">No notifications yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                {inAppItems.map((n) => (
                  <div
                    key={n.id}
                    onClick={() => markOneRead(n.id)}
                    className={`rounded-[8px] border p-2.5 text-xs cursor-pointer ${
                      n.read_at
                        ? 'border-[#C9D2DC] bg-white'
                        : 'border-[#F4C4B6] bg-[#FCE5DE]/40'
                    }`}
                  >
                    <p className="text-[#252D38] leading-snug">{n.body}</p>
                    <div className="flex items-center justify-between mt-1.5 text-[11px] text-[#4F5C6A]">
                      <span>{formatDateTimeIst(n.created_at)}</span>
                      {n.order_id && (
                        <Link
                          to={profile?.role === 'shopkeeper' ? '/shopkeeper/orders' : `/orders/${n.order_id}`}
                          onClick={() => setOpen(false)}
                          className="font-medium text-[#AD3B24] hover:underline"
                        >
                          Open
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
