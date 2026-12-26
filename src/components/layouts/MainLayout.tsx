import { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useCredits } from '@/hooks/useCredits';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { createAlipayOrder, renderAndSubmitAlipayForm } from '@/api/alipay';
import {
  LayoutDashboard, Video, FolderOpen, ImageIcon,
  Menu, ChevronRight, Sparkles, ShoppingBag,
  Package, Users2, CreditCard, Wand2,
  Search, X, ArrowRight, Scissors, Moon, Sun,
  Layers, Share2, Code2, Gift, LayoutGrid, Bell, House, CheckCheck, LogOut,
  Zap, History, CheckCircle2, ChevronDown, Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { supabase } from '@/db/supabase';
import { OPEN_CREDITS_DIALOG_EVENT, REGISTER_BONUS_CREDITS } from '@/lib/creditGuard';
import { redeemCoupon } from '@/api/credits';
import type { CreditLog } from '@/types/types';

// ── FE-UX 主题持久化 hook ─────────────────────────────────────────────────
export type ThemeType = 'light' | 'dark';

function useThemePersist() {
  const [theme, setTheme] = useState<ThemeType>(() => {
    return 'dark';
  });

  return { theme, setTheme };
}

// AI工具箱二级菜单条目
const AI_TOOLBOX_ITEMS = [
  { label: 'Prompt知识库', path: '/knowledge', badge: 'Prompt', badgeColor: '#14b8a6', desc: '聚合优质 Prompt，整合提效写作' },
  { label: '商品带货脚本', path: '/script', badge: '脚本', badgeColor: '#a855f7', desc: '智能生成短视频爆款带货脚本' },
  { label: '爆款风格复刻', path: '/style-copy', badge: '热门', badgeColor: '#f97316', desc: '一键复刻高转化内容风格' },
  { label: '直播高光切片', path: '/live-highlight', badge: 'NEW', badgeColor: '#ef4444', desc: 'AI自动识别直播精华' },
  { label: '口播台词优化', path: '/emotion-analysis', badge: '口播', badgeColor: '#6366f1', desc: '深度优化台词表达与情感重音' },
  { label: '竞品爆款分析', path: '/competitor', badge: '24h', badgeColor: '#3b82f6', desc: '抓取竞品爆款视频策略' },
  { label: '作品流量预测', path: '/analytics', badge: '预测', badgeColor: '#22c55e', desc: '实时追踪完播率与流量预测' },
];

const navGroups = [
  {
    label: '主要功能',
    items: [
      { path: '/video/create', label: '工作台', icon: Video },
      { path: '/product-selection', label: '智能选品', icon: ShoppingBag },
      { path: '/products', label: '商品管理', icon: Package },
      { path: '/avatars', label: '数字人库', icon: Users2 },
      { path: '/video/edit', label: '视频剪辑', icon: Scissors },
      { path: '/works', label: '作品素材', icon: FolderOpen },
      // AI工具箱通过 AIToolboxNavItem 单独渲染
      { path: '/export-formats', label: '跨平台导出', icon: Layers },
      // 多平台分析通过 MultiPlatformNavItem 单独渲染（含 RSI 自进化二级菜单）
    ],
  },
  {
    label: '生态扩展',
    items: [
      { path: '/team', label: '团队协作空间', icon: Users2 },
      { path: '/open-api', label: '开放 API', icon: Code2 },
    ],
  },
];

// F-09: 全局搜索结果类型
type SearchResult = {
  id: string;
  type: 'product' | 'video' | 'material';
  label: string;
  sub?: string;
  path: string;
};

// F-09: 全局搜索组件
function GlobalSearch({ isDarkHeader }: { isDarkHeader: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  // Ctrl+K / Cmd+K 快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setOpen(v => !v);
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
    if (!open) { setQuery(''); setResults([]); }
  }, [open]);

  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); return; }
    setSearching(true);
    try {
      const [pRes, vRes, mRes] = await Promise.all([
        supabase.from('products').select('id,name,category').ilike('name', `%${q}%`).limit(4),
        supabase.from('video_projects').select('id,title,status').ilike('title', `%${q}%`).limit(4),
        supabase.from('materials').select('id,name,type').ilike('name', `%${q}%`).limit(3),
      ]);
      const mapped: SearchResult[] = [
        ...(pRes.data ?? []).map(p => ({ id: p.id, type: 'product' as const, label: p.name, sub: p.category, path: '/products' })),
        ...(vRes.data ?? []).map(v => ({ id: v.id, type: 'video' as const, label: v.title || '未命名视频', sub: v.status, path: '/works' })),
        ...(mRes.data ?? []).map(m => ({ id: m.id, type: 'material' as const, label: m.name, sub: m.type, path: '/works' })),
      ];
      setResults(mapped);
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => doSearch(query), 300);
    return () => clearTimeout(timer);
  }, [query, doSearch]);

  const typeConfig = {
    product: { label: '商品', icon: Package, color: 'text-orange-500 bg-orange-500/10' },
    video: { label: '视频', icon: Video, color: 'text-primary bg-primary/10' },
    material: { label: '素材', icon: ImageIcon, color: 'text-info bg-info/10' },
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={cn(
          "flex items-center gap-2 h-9 px-3 rounded-lg border transition-colors text-sm md:w-[420px] w-full min-w-0",
          isDarkHeader
            ? "border-white/10 bg-white/5 hover:bg-white/10 text-white/50"
            : "border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-500"
        )}
      >
        <Search className={cn("w-4 h-4 shrink-0", isDarkHeader ? "text-white/40" : "text-zinc-400")} />
        <span className={cn("hidden md:inline truncate", isDarkHeader ? "text-white/60" : "text-zinc-500")}>搜索商品、视频、素材</span>
      </button>

      {/* 全屏搜索弹窗 */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4" onClick={() => setOpen(false)}>
          {/* 遮罩 */}
          <div className="absolute inset-0 bg-background/80 backdrop-blur-sm" />
          {/* 搜索面板 */}
          <div
            className="relative w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* 搜索输入框 */}
            <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
              <Search className="w-4 h-4 text-muted-foreground shrink-0" />
              <input
                ref={inputRef}
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="搜索商品、视频、素材"
                className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground text-foreground"
              />
              {searching && <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />}
              <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 搜索结果 */}
            <div className="max-h-72 overflow-y-auto">
              {query.trim() === '' ? (
                <div className="py-8 text-center text-sm text-muted-foreground">
                  输入关键词搜索商品、视频或素材
                </div>
              ) : results.length === 0 && !searching ? (
                <div className="py-8 text-center text-sm text-muted-foreground">
                  未找到「{query}」相关内容
                </div>
              ) : (
                <div className="p-2 space-y-0.5">
                  {results.map(r => {
                    const { icon: Icon, color, label } = typeConfig[r.type];
                    return (
                      <button
                        key={r.id}
                        onClick={() => { navigate(r.path); setOpen(false); }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-muted/60 transition-colors text-left"
                      >
                        <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center shrink-0', color)}>
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">{r.label}</p>
                          <p className="text-xs text-muted-foreground">{label}{r.sub ? ` · ${r.sub}` : ''}</p>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 底部提示 */}
            <div className="px-4 py-2.5 border-t border-border/50 flex items-center gap-3 text-[11px] text-muted-foreground bg-muted/20">
              <span className="flex items-center gap-1"><kbd className="font-mono bg-background border border-border rounded px-1">↑↓</kbd>导航</span>
              <span className="flex items-center gap-1"><kbd className="font-mono bg-background border border-border rounded px-1">↵</kbd>前往</span>
              <span className="flex items-center gap-1"><kbd className="font-mono bg-background border border-border rounded px-1">Esc</kbd>关闭</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// AI工具箱二级子菜单导航项
function AIToolboxNavItem({ onNavClick }: { onNavClick?: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(location.pathname.startsWith('/ai-toolbox'));
  const isActive = location.pathname.startsWith('/ai-toolbox');

  return (
    <div>
      {/* 主按钮 */}
      <button
        onClick={() => setOpen(v => !v)}
        className={cn(
          'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-150 group',
          isActive
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
        )}
      >
        <LayoutGrid className={cn('w-4 h-4 shrink-0 transition-colors', isActive ? 'text-primary' : 'text-sidebar-foreground/50 group-hover:text-sidebar-foreground')} />
        <span className="flex-1 text-left">AI工具箱</span>
        <ChevronDown className={cn('w-3.5 h-3.5 shrink-0 text-sidebar-foreground/40 transition-transform duration-200', open && 'rotate-180')} />
      </button>

      {/* 二级子菜单 */}
      {open && (
        <div className="ml-3 mt-0.5 border-l border-sidebar-border/50 pl-5 space-y-0.5 pb-1">
          {AI_TOOLBOX_ITEMS.map((item) => (
            <button
              key={item.label}
              onClick={() => { navigate(item.path); onNavClick?.(); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-sidebar-foreground/60 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 transition-all duration-100 group text-left"
            >
              <span className="truncate">{item.label}</span>
              <span
                className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full leading-none"
                style={{ background: `${item.badgeColor}22`, color: item.badgeColor, border: `1px solid ${item.badgeColor}44` }}
              >
                {item.badge}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// 多平台分析二级菜单条目
const MULTI_PLATFORM_ITEMS = [
  { label: '数据分析', path: '/data-feedback', badge: '分析', badgeColor: '#3b82f6', desc: '多平台投放效果追踪与洞察' },
  { label: 'RSI 自进化', path: '/rsi-evolution', badge: 'NEW', badgeColor: '#8b5cf6', desc: '评测驱动自进化闭环' },
];

// 多平台分析二级子菜单导航项（参照 AI 工具箱模式）
function MultiPlatformNavItem({ onNavClick }: { onNavClick?: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(
    location.pathname.startsWith('/data-feedback') || location.pathname.startsWith('/rsi-evolution'),
  );
  const isActive = location.pathname.startsWith('/data-feedback') || location.pathname.startsWith('/rsi-evolution');

  return (
    <div>
      {/* 主按钮 */}
      <button
        onClick={() => setOpen(v => !v)}
        className={cn(
          'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-150 group',
          isActive
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
        )}
      >
        <Share2 className={cn('w-4 h-4 shrink-0 transition-colors', isActive ? 'text-primary' : 'text-sidebar-foreground/50 group-hover:text-sidebar-foreground')} />
        <span className="flex-1 text-left">多平台分析</span>
        <ChevronDown className={cn('w-3.5 h-3.5 shrink-0 text-sidebar-foreground/40 transition-transform duration-200', open && 'rotate-180')} />
      </button>

      {/* 二级子菜单 */}
      {open && (
        <div className="ml-3 mt-0.5 border-l border-sidebar-border/50 pl-5 space-y-0.5 pb-1">
          {MULTI_PLATFORM_ITEMS.map((item) => (
            <button
              key={item.label}
              onClick={() => { navigate(item.path); onNavClick?.(); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-sidebar-foreground/60 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 transition-all duration-100 group text-left"
            >
              <span className="truncate">{item.label}</span>
              <span
                className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full leading-none"
                style={{ background: `${item.badgeColor}22`, color: item.badgeColor, border: `1px solid ${item.badgeColor}44` }}
              >
                {item.badge}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function NavItem({ path, label, icon: Icon, active, onClick }: {
  path: string; label: string; icon: typeof LayoutDashboard; active: boolean; onClick?: () => void;
}) {
  return (
    <Link to={path} onClick={onClick}>

      <div className={cn(
        'flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 group',
        active
          ? 'bg-sidebar-primary text-sidebar-primary-foreground shadow-sm'
          : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
      )}>
        <Icon className={cn('w-5 h-5 shrink-0', active && 'text-sidebar-primary-foreground')} />
        <span className="text-sm font-medium truncate">{label}</span>
        {active && <ChevronRight className="w-3.5 h-3.5 ml-auto opacity-70" />}
      </div>
    </Link>
  );
}

function SidebarContent({ onNavClick }: { onNavClick?: () => void }) {
  const location = useLocation();
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    toast.success('已退出登录');
    navigate('/login');
  };

  const isActive = (path: string) => {
    if (path === '/') return location.pathname === '/';
    return location.pathname.startsWith(path);
  };

  const username = profile?.username ?? '用户';
  const initial = username[0]?.toUpperCase() ?? 'U';

  return (
    <div className="flex flex-col h-full bg-sidebar sidebar-gradient">
      {/* Logo — 点击跳转官网 */}
      <Link to="/landing" onClick={onNavClick} className="block">
        <div className="flex items-center gap-3 px-4 py-5 border-b border-sidebar-border transition-colors hover:bg-sidebar-accent/50">
          <img src="/shopro.png" className="w-9 h-9 object-contain shrink-0" alt="Shopro Logo" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-sidebar-foreground truncate">电商AIGC带货视频</p>
            <p className="text-xs text-sidebar-foreground/50">AI驱动 · 高效带货</p>
          </div>
        </div>
      </Link>

      {/* 导航：预留底部安全区空间，确保「生态扩展」分组末尾条目不被机型底栏遮挡 */}
      <nav className="flex-1 px-3 py-3 space-y-4 overflow-y-auto min-h-0" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
        {navGroups.map((group) => (
          <div key={group.label}>
            <p className="text-xs font-medium text-sidebar-foreground/40 uppercase tracking-wider px-3 mb-1.5">
              {group.label}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavItem key={item.path} {...item} active={isActive(item.path)} onClick={onNavClick} />
              ))}
              {/* 「跨平台导出」后紧接「多平台分析」，AI工具箱置于其后 */}
              {group.label === '主要功能' && (
                <>
                  <MultiPlatformNavItem onNavClick={onNavClick} />
                  <AIToolboxNavItem onNavClick={onNavClick} />
                </>
              )}
            </div>
          </div>
        ))}
      </nav>
    </div>
  );
}

// ── 顶栏快捷图标按钮 ─────────────────────────────────────────────────────
function TopBarQuickLink({ to, icon: Icon, label }: { to: string; icon: React.ElementType; label: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const isActive = location.pathname === to;
  return (
    <Button
      variant="ghost"
      size="sm"
      title={label}
      onClick={() => navigate(to)}
      className={cn(
        'h-8 w-8 p-0 flex items-center justify-center rounded-lg transition-colors',
        isActive
          ? 'text-primary bg-primary/10'
          : 'text-muted-foreground hover:text-foreground hover:bg-muted',
      )}
    >
      <Icon className="w-4 h-4" />
    </Button>
  );
}

// ── 通知 Bell（顶栏）─────────────────────────────────────────────────────
const NOTIF_INITIAL = [
  { id: '1', title: '视频生成完成', body: '「烟酰胺精华28天变白挑战」已生成完毕', time: '2分钟前', unread: true },
  { id: '2', title: '限时积分奖励', body: '5月大促期间生成视频可获双倍积分', time: '1小时前', unread: true },
  { id: '3', title: '系统更新 v42', body: 'AI工具箱升级、数字人库融合视频模板', time: '5小时前', unread: false },
];

function TopBarNotificationBell({ isDarkHeader }: { isDarkHeader: boolean }) {
  const navigate = useNavigate();
  const [notifs, setNotifs] = useState(NOTIF_INITIAL);
  const unread = notifs.filter(n => n.unread).length;

  const markAllRead = (e: React.MouseEvent) => {
    e.stopPropagation();
    setNotifs(prev => prev.map(n => ({ ...n, unread: false })));
  };

  const markOneRead = (id: string) => {
    setNotifs(prev => prev.map(n => n.id === id ? { ...n, unread: false } : n));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={cn("relative shrink-0", isDarkHeader ? "text-white/60 hover:text-white hover:bg-white/10" : "text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100")}>
          <Bell className="w-4 h-4" />
          {unread > 0 && (
            <span className={cn("absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-destructive border-2", isDarkHeader ? "border-[#0e0e12]" : "border-white")} />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/50">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-primary" />
            <span className="font-semibold text-sm">消息通知</span>
            {unread > 0 && (
              <Badge className="h-4 px-1.5 text-[10px] bg-destructive text-destructive-foreground">{unread}</Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            {unread > 0 && (
              <button
                onClick={markAllRead}
                className="text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-0.5"
              >
                <CheckCheck className="w-3 h-3" />一键已读
              </button>
            )}
            <button
              onClick={() => navigate('/notifications')}
              className="text-xs text-primary hover:underline flex items-center gap-0.5"
            >
              全部<ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
        <div className="divide-y divide-border/30">
          {notifs.map(n => (
            <div
              key={n.id}
              onClick={() => markOneRead(n.id)}
              className={cn('px-4 py-3 hover:bg-muted/50 cursor-pointer transition-colors', n.unread && 'bg-primary/3')}
            >
              <div className="flex items-start gap-2">
                {n.unread && <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0 mt-1.5" />}
                <div className={cn('flex-1 min-w-0', !n.unread && 'pl-3.5')}>
                  <p className={cn('text-sm leading-snug truncate', n.unread ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{n.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{n.body}</p>
                  <p className="text-[10px] text-muted-foreground/60 mt-1">{n.time}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="px-4 py-2.5 border-t border-border/30">
          <Button
            variant="ghost"
            size="sm"
            className="w-full h-8 text-xs text-muted-foreground hover:text-primary gap-1.5 justify-center"
            onClick={() => navigate('/notifications')}
          >
            <Bell className="w-3.5 h-3.5" />前往消息中心
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── 积分变动时间格式化（模块级，供弹窗明细复用）───────────────────────────────
function fmtCreditTime(d: string) {
  try {
    const dt = new Date(d);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  } catch {
    return d;
  }
}

// ── 积分详情与充值弹窗 ───────────────────────────────────────────────────
interface RechargePackage {
  id: string;
  name: string;
  credits: number;
  bonus: number;
  price: number;
  tag: string;
  popular?: boolean;
}

function CreditsDetailModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user } = useAuth();
  const { creditsLeft, refresh: refreshCredits } = useCredits();
  const [activeTab, setActiveTab] = useState<'recharge' | 'history'>('recharge');
  const [packages, setPackages] = useState<RechargePackage[]>([]);
  const [loadingPkgs, setLoadingPkgs] = useState(false);
  const [selectedPkg, setSelectedPkg] = useState<string>('');
  const [couponCode, setCouponCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [logs, setLogs] = useState<CreditLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [payingPlanId, setPayingPlanId] = useState('');

  // 充值套餐必须来自 plans 表 level<0 的加油包，服务端按 plan_id 定价才能成功下单与到账
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoadingPkgs(true);
      try {
        const { data, error } = await supabase
          .from('plans')
          .select('id, name, price, credits, is_popular, level')
          .lt('level', 0)
          .order('level', { ascending: true });
        if (error) throw error;
        const list: RechargePackage[] = (Array.isArray(data) ? data : []).map((p) => ({
          id: String(p.id),
          name: String(p.name),
          credits: Number(p.credits) || 0,
          bonus: 0,
          price: Number(p.price) || 0,
          tag: `约 ${Math.floor((Number(p.credits) || 0) / 10)} 个成片`,
          popular: Boolean(p.is_popular),
        }));
        if (cancelled) return;
        setPackages(list);
        setSelectedPkg(list.find((p) => p.popular)?.id ?? list[0]?.id ?? '');
      } catch (err) {
        console.error('[CreditsDetailModal] 加载充值套餐失败:', err);
        if (!cancelled) setPackages([]);
      } finally {
        if (!cancelled) setLoadingPkgs(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // 真实积分变动明细：从 credit_logs 读取当前用户最近流水（与 CreditsPage 口径一致）
  const loadLogs = useCallback(async () => {
    if (!user?.id) return;
    setLoadingLogs(true);
    try {
      const { data } = await supabase
        .from('credit_logs')
        .select('id, user_id, amount, type, action, description, credits_after, balance_after, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20);
      setLogs(Array.isArray(data) ? (data as CreditLog[]) : []);
    } catch (err) {
      console.error('[CreditsDetailModal] 加载积分明细失败:', err);
    } finally {
      setLoadingLogs(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (open) loadLogs();
  }, [open, loadLogs]);

  // 余额变动（含兑换核销、扣费、退款）时刷新明细与顶部余额，保证「积分记录」即时更新
  useEffect(() => {
    if (!open) return;
    const handleChanged = () => { loadLogs(); refreshCredits(); };
    window.addEventListener('credits_changed', handleChanged);
    return () => window.removeEventListener('credits_changed', handleChanged);
  }, [open, loadLogs, refreshCredits]);

  const handleRedeem = async () => {
    const code = couponCode.trim();
    if (!code) { toast.error('请输入兑换码'); return; }
    if (redeeming) return; // 防重复提交
    if (!user?.id) { toast.error('请先登录后再兑换'); return; }

    setRedeeming(true);
    try {
      const res = await redeemCoupon(code);
      if (res.success) {
        toast.success(res.message);
        setCouponCode('');
        // 即时刷新：顶部余额展示 + 弹窗余额卡片 + 积分变动明细
        window.dispatchEvent(new CustomEvent('credits_changed', { detail: { creditsLeft: res.balance } }));
        refreshCredits();
        loadLogs();
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      console.error('[CreditsDetailModal] 兑换异常:', err);
      toast.error('系统异常，请稍后重试');
    } finally {
      setRedeeming(false);
    }
  };

  // 立即充值：直接创建支付宝订单并整页跳转官方收银台，不再经二次支付弹窗
  const handlePay = async (pkg: RechargePackage) => {
    if (payingPlanId) return;
    if (!user?.id) { toast.error('请先登录后再充值'); return; }
    setPayingPlanId(pkg.id);
    const toastId = toast.loading(`正在创建支付宝订单（${pkg.name}）…`);
    try {
      const order = await createAlipayOrder(pkg.id);
      toast.success(`订单 ${order.order_no} 已创建，正在跳转支付宝支付 ¥${order.amount}…`, { id: toastId });
      renderAndSubmitAlipayForm(order.payment_html);
    } catch (err) {
      console.error('[CreditsDetailModal] 支付宝下单失败:', err);
      toast.error('支付服务暂时不可用，请稍后重试', { id: toastId });
    } finally {
      setPayingPlanId('');
    }
  };

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[92vw] max-w-[580px] max-h-[88vh] p-0 overflow-hidden bg-[#16151f] border border-pink-500/20 text-white rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col my-auto">
        <DialogHeader className="p-3.5 sm:p-5 pb-2.5 sm:pb-3.5 bg-gradient-to-r from-pink-950/40 via-purple-950/30 to-zinc-900 border-b border-white/10 shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 sm:gap-2.5">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-pink-500 to-rose-500 flex items-center justify-center shadow-lg shadow-pink-500/20 shrink-0">
                <Zap className="w-4 h-4 sm:w-5 sm:h-5 text-white fill-white" />
              </div>
              <div>
                <DialogTitle className="text-base sm:text-lg font-bold text-white flex items-center gap-1.5 sm:gap-2">
                  积分管理与充值
                  <Badge variant="outline" className="border-pink-500/40 text-pink-400 text-[9px] sm:text-[10px] font-normal py-0">10积分 = 1元</Badge>
                </DialogTitle>
                <p className="text-[10px] sm:text-xs text-zinc-400 mt-0.5">新用户免费赠送 {REGISTER_BONUS_CREDITS} 积分，生成视频消耗 10 积分/次</p>
              </div>
            </div>
          </div>

          {/* 当前余额卡片 */}
          <div className="mt-2.5 sm:mt-3.5 p-2.5 sm:p-3.5 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between">
            <div>
              <span className="text-[10px] sm:text-xs text-zinc-400">可用积分余额</span>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-xl sm:text-2xl font-bold font-mono text-pink-300">{creditsLeft.toLocaleString()}</span>
                <span className="text-[10px] sm:text-xs text-pink-400 font-medium">积分 (约可生成 {Math.floor(creditsLeft / 10)} 个成片)</span>
              </div>
            </div>
            <div className="text-right">
              <span className="text-[9px] sm:text-[11px] text-zinc-400 block">注册赠送</span>
              <span className="text-[10px] sm:text-xs text-emerald-400 font-medium">已到账 (+{REGISTER_BONUS_CREDITS})</span>
            </div>
          </div>

          {/* 切换 Tab */}
          <div className="flex gap-1.5 sm:gap-2 pt-2.5 sm:pt-3">
            <button
              onClick={() => setActiveTab('recharge')}
              className={cn('flex-1 py-1.5 sm:py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-all flex items-center justify-center gap-1 sm:gap-1.5',
                activeTab === 'recharge' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'text-zinc-400 hover:text-white bg-white/5')}
            >
              <CreditCard className="w-3 h-3 sm:w-3.5 sm:h-3.5" />积分充值套餐
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className={cn('flex-1 py-1.5 sm:py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-all flex items-center justify-center gap-1.5',
                activeTab === 'history' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'text-zinc-400 hover:text-white bg-white/5')}
            >
              <History className="w-3 h-3 sm:w-3.5 sm:h-3.5" />变动明细
            </button>
          </div>
        </DialogHeader>

        <div className="p-3.5 sm:p-5 pt-2.5 sm:pt-3 overflow-y-auto space-y-3 sm:space-y-4 flex-1">
          {activeTab === 'recharge' ? (
            <>
              {/* 充值套餐网格：移动端精致紧凑排版 */}
              {loadingPkgs ? (
                <div className="flex items-center justify-center py-8 gap-2 text-xs text-zinc-400">
                  <Loader2 className="w-4 h-4 animate-spin" />正在加载充值套餐…
                </div>
              ) : packages.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 gap-2 text-xs text-zinc-400">
                  <CreditCard className="w-6 h-6 text-zinc-600" />暂无可购充值套餐，请稍后重试
                </div>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                {packages.map(pkg => (
                  <div
                    key={pkg.id}
                    onClick={() => setSelectedPkg(pkg.id)}
                    className={cn(
                      'relative p-2.5 sm:p-3.5 rounded-xl border cursor-pointer transition-all duration-200 flex flex-col justify-between',
                      selectedPkg === pkg.id
                        ? 'bg-amber-500/10 border-amber-500 shadow-md shadow-amber-500/10 scale-[1.01]'
                        : 'bg-white/5 border-white/10 hover:border-amber-500/40'
                    )}
                  >
                    {pkg.popular && (
                      <span className="absolute -top-2 right-2.5 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-sm">
                        {pkg.tag}
                      </span>
                    )}
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-zinc-200">{pkg.name}</span>
                        {!pkg.popular && <span className="text-[9px] text-amber-400/80">{pkg.tag}</span>}
                      </div>
                      <div className="mt-1.5 flex items-baseline gap-1">
                        <span className="text-lg sm:text-xl font-bold font-mono text-white">{pkg.credits}</span>
                        <span className="text-[11px] text-zinc-400">积分</span>
                        {pkg.bonus > 0 && (
                          <Badge className="ml-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9px] px-1 py-0">
                            +{pkg.bonus}赠额
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-white/10 flex items-center justify-between">
                      <div className="flex items-baseline gap-0.5">
                        <span className="text-[11px] text-amber-400 font-bold">¥</span>
                        <span className="text-base sm:text-lg font-bold text-amber-300 font-mono">{pkg.price}</span>
                      </div>
                      <Button
                        size="sm"
                        onClick={(e) => { e.stopPropagation(); void handlePay(pkg); }}
                        disabled={Boolean(payingPlanId)}
                        className={cn('h-6 sm:h-7 text-[10px] sm:text-xs px-2.5 font-medium rounded-lg', selectedPkg === pkg.id ? 'bg-gradient-to-r from-pink-500 to-rose-500 text-white' : 'variant-outline text-zinc-300')}
                      >
                        {payingPlanId === pkg.id ? (
                          <><Loader2 className="w-3 h-3 animate-spin mr-1" />正在跳转…</>
                        ) : '立即充值'}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              )}

              {/* 兑换码兑换 */}
              <div className="mt-2 p-2.5 sm:p-3 rounded-xl bg-white/5 border border-white/10 space-y-1.5">
                <span className="text-[11px] sm:text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Gift className="w-3.5 h-3.5 text-pink-400" />兑换码 / 卡券快速核销
                </span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponCode}
                    onChange={e => setCouponCode(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleRedeem(); } }}
                    disabled={redeeming}
                    placeholder="输入兑换码 (例如 VIP888)"
                    className="flex-1 h-7.5 sm:h-8 px-2.5 rounded-lg bg-black/40 border border-white/15 text-[11px] sm:text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-pink-500 disabled:opacity-60"
                  />
                  <Button
                    size="sm"
                    onClick={handleRedeem}
                    disabled={redeeming}
                    className="h-7.5 sm:h-8 text-xs px-3 bg-pink-500 hover:bg-pink-600 text-white font-semibold rounded-lg disabled:opacity-60"
                  >
                    {redeeming ? (<><Loader2 className="w-3 h-3 animate-spin mr-1" />兑换中</>) : '兑换'}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            /* 变动明细：真实积分流水 */
            <div className="space-y-2">
              {loadingLogs && logs.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-8 text-zinc-400 text-xs">
                  <Loader2 className="w-4 h-4 animate-spin" />加载变动明细…
                </div>
              ) : logs.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">暂无积分变动记录</div>
              ) : (
                logs.map(log => {
                  const isGain = log.amount > 0;
                  return (
                    <div key={log.id} className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between hover:bg-white/8 transition-colors">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0',
                          isGain ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-pink-500/20 text-pink-400 border border-pink-500/30')}>
                          {isGain ? '+' : '-'}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{log.description}</p>
                          <p className="text-[10px] text-zinc-400 mt-0.5">{fmtCreditTime(log.created_at)}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className={cn('text-sm font-bold font-mono block', isGain ? 'text-emerald-400' : 'text-pink-400')}>
                          {isGain ? `+${log.amount}` : log.amount}
                        </span>
                        <span className="text-[10px] text-zinc-500">余额 {log.credits_after ?? log.balance_after ?? '--'}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>

    </>
  );
}

// ── 顶栏用户菜单 ──────────────────────────────────────────────────────────
const DEFAULT_AVATAR = 'https://pica.zhimg.com/v2-d69f515a23964f8fba2ccedb7385de86_1440w.jpg';

function getDisplayAvatar(url: string | null | undefined) {
  if (!url || url.includes('dicebear.com')) {
    return DEFAULT_AVATAR;
  }
  return url;
}

function TopBarUserMenu({ isDarkHeader }: { isDarkHeader: boolean }) {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();

  const username = profile?.username ?? '用户';
  const initial = username[0]?.toUpperCase() ?? 'U';

  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        "h-8 px-2 gap-2 shrink-0",
        isDarkHeader
          ? "hover:bg-white/10 text-white/80 hover:text-white"
          : "hover:bg-zinc-100 text-zinc-700 hover:text-zinc-950"
      )}
      onClick={() => navigate('/profile')}
      title="个人中心"
    >
      <Avatar className="w-6 h-6 shrink-0">
        <AvatarImage src={getDisplayAvatar(profile?.avatar_url)} />
        <AvatarFallback className="bg-primary text-primary-foreground text-[10px] font-semibold">
          {initial}
        </AvatarFallback>
      </Avatar>
      <span className={cn("text-sm font-medium hidden md:block max-w-[80px] truncate", isDarkHeader ? "text-white/80" : "text-zinc-700")}>{username}</span>
    </Button>
  );
}

export default function MainLayout({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [creditsModalOpen, setCreditsModalOpen] = useState(false);
  const { theme, setTheme } = useThemePersist();
  const location = useLocation();
  const { profile, signOut } = useAuth();
  const { creditsLeft } = useCredits();
  const navigate = useNavigate();

  // 判断是否为生成视频界面
  const isVideoCreatePage = location.pathname.startsWith('/video/create');
  const isVideoEditPage = location.pathname.startsWith('/video/edit');

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('theme-ecommerce');
    root.classList.add('dark');
    localStorage.setItem('theme', 'dark');
  }, []);

  // 积分不足守卫：任何生成入口余额不足时经全局事件自动弹出「积分管理与充值」弹窗（默认充值 Tab）
  useEffect(() => {
    const openCredits = () => setCreditsModalOpen(true);
    window.addEventListener(OPEN_CREDITS_DIALOG_EVENT, openCredits);
    return () => window.removeEventListener(OPEN_CREDITS_DIALOG_EVENT, openCredits);
  }, []);

  return (
    <div className="flex min-h-screen w-full bg-background">
      {/* 桌面端侧边栏 (固定在左侧，不随右侧页面上下滑动) */}
      <aside className={cn(
        "hidden lg:flex flex-col w-64 shrink-0 sticky top-0 h-screen",
        !isVideoCreatePage && "border-r border-sidebar-border/50"
      )}>
        <SidebarContent />
      </aside>

      {/* 主内容区 */}
      <div className="flex-1 min-w-0 flex flex-col overflow-x-hidden">
        {/* 顶部栏：移动端汉堡 + 全局搜索（桌面端也显示） */}
        {!isVideoEditPage && (() => {
          const isDarkHeader = isVideoCreatePage;
          return (
            <header className={cn("flex items-center gap-3 px-4 h-14 border-b shrink-0 sticky top-0 z-30 backdrop-blur-sm", isDarkHeader ? "bg-[#0e0e12]/95 border-white/5" : "bg-white/95 dark:bg-card/95 border-zinc-200 dark:border-border")}>
              {/* 移动端菜单 */}
              <div className="lg:hidden">
                <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                  <SheetTrigger asChild>
                    <Button variant="ghost" size="icon" className={cn("shrink-0", isDarkHeader ? "text-white/80 hover:text-white hover:bg-white/10" : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100")}>
                      <Menu className="w-5 h-5" />
                    </Button>
                  </SheetTrigger>
                  <SheetContent side="left" className="w-64 p-0 bg-sidebar border-sidebar-border">
                    <SidebarContent onNavClick={() => setMobileOpen(false)} />
                  </SheetContent>
                </Sheet>
              </div>

              {/* 移动端 Logo */}
              <Link to="/landing" className="lg:hidden flex items-center gap-2 min-w-0 shrink-0">
                <img src="/shopro.png" className="w-7 h-7 object-contain shrink-0" alt="Shopro Logo" />
                <span className={cn("font-semibold text-sm truncate", isDarkHeader ? "text-white" : "text-zinc-900")}>电商AIGC带货视频</span>
              </Link>

              {/* 占位弹性空间 */}
              <div className="flex-1 min-w-0" />

              {/* 右上角工具栏：通知 + 邀请有礼 + 积分余额 + 头像 */}
              <div className="flex items-center gap-2 shrink-0">
                {/* 消息通知 */}
                <TopBarNotificationBell isDarkHeader={isDarkHeader} />

                {/* 邀请有礼 */}
                <div className="hidden md:flex items-center">
                  <Link to="/credits?tab=invite">
                    <button className="flex items-center gap-1.5 h-8 px-3 rounded-full font-bold text-[11px] sm:text-xs text-white bg-gradient-to-r from-[#FFB706] to-[#FF5E03] shadow-md shadow-orange-500/20 hover:brightness-110 active:scale-95 transition-all duration-200">
                      <Gift className="w-3.5 h-3.5 shrink-0 text-white" />
                      <span>邀请有礼</span>
                    </button>
                  </Link>
                </div>

                {/* 积分余额按钮 (触发积分管理/充值弹窗) */}
                <div className="hidden md:flex items-center">
                  <button
                    onClick={() => setCreditsModalOpen(true)}
                    className="flex items-center gap-1.5 h-8 px-3.5 rounded-full font-bold text-xs text-white bg-gradient-to-r from-pink-500 via-rose-500 to-pink-600 border border-pink-400/50 hover:brightness-110 active:scale-95 transition-all duration-200 shadow-md shadow-pink-500/25"
                    title="点击管理积分与充值"
                  >
                    <Zap className="w-3.5 h-3.5 text-white fill-white shrink-0 animate-pulse" />
                    <span>积分余额: <strong className="font-extrabold font-mono text-amber-200 drop-shadow-sm">{creditsLeft.toLocaleString()}</strong></span>
                  </button>
                </div>

                {/* 头像 */}
                <TopBarUserMenu isDarkHeader={isDarkHeader} />

                {/* 退出登录 */}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn(
                    "h-8 px-2 shrink-0 flex items-center gap-1.5 transition-colors rounded-lg",
                    isDarkHeader
                      ? "text-white/60 hover:text-red-400 hover:bg-red-500/10"
                      : "text-zinc-500 hover:text-red-600 hover:bg-red-50"
                  )}
                  title="退出登录"
                  onClick={async () => {
                    try {
                      await signOut();
                    } catch (e: any) {
                      console.error('Logout error:', e);
                    }
                    toast.success('已成功退出登录');
                    navigate('/login');
                  }}
                >
                  <LogOut className="w-4 h-4" />
                  <span className="text-xs font-semibold hidden md:inline">退出</span>
                </Button>
              </div>
            </header>
          );
        })()}

        {/* 页面内容 */}
        <main className="flex-1 min-w-0 overflow-x-hidden">
          {children}
        </main>
      </div>

      {/* 积分详情与充值弹窗 */}
      <CreditsDetailModal open={creditsModalOpen} onOpenChange={setCreditsModalOpen} />
    </div>
  );
}
