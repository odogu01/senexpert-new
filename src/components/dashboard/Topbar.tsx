'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Bell, 
  User, 
  LogOut, 
  Settings, 
  ChevronDown, 
  Plus,
  Search,
  LogOut as LogOutIcon,
  Menu,
  X
} from 'lucide-react';
import { useAuth } from '@/lib/authContext';
import { useRouter } from 'next/navigation';
import { useNotifications, useUnreadCount, useMarkAllNotificationsAsRead } from '@/hooks/api';
import type { UserRole } from '@/lib/database.types';
import type { Notification } from '@/lib/database.types';

interface TopbarProps {
  userRole?: UserRole;
  sidebarCollapsed?: boolean;
  onMenuClick?: () => void;
  avatarUrl?: string;
  userName?: string;
}

const roleDisplayNames: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Administrator',
  accountant: 'Accountant',
  hr: 'HR',
  field: 'Field',
  operator: 'Operator',
  dev: 'Developer',
};

export default function Topbar({ 
  userRole = 'field', 
  sidebarCollapsed = false, 
  onMenuClick, 
  avatarUrl, 
  userName: propUserName,
}: TopbarProps) {
  const router = useRouter();
  const { logout } = useAuth();
  const [userName, setUserName] = useState(propUserName || 'User');
  const [avatar, setAvatar] = useState(avatarUrl || '');
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isQuickActionsOpen, setIsQuickActionsOpen] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const searchInventory = (event: React.FormEvent) => {
    event.preventDefault();
    if (!searchText.trim()) return;
    router.push(`/dashboard/inventory?search=${encodeURIComponent(searchText.trim())}`);
    setIsMobileSearchOpen(false);
  };
  const [isMobileNotificationsOpen, setIsMobileNotificationsOpen] = useState(false);
  const [isMobileProfileOpen, setIsMobileProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const quickActionsRef = useRef<HTMLDivElement>(null);
  const notificationIdsRef = useRef<Set<string> | null>(null);
  const notificationAudioRef = useRef<HTMLAudioElement | null>(null);

  const actualRoleLabel = roleDisplayNames[userRole];

  // Set initial values from props
  useEffect(() => {
    if (propUserName) {
      setUserName(propUserName);
    }
  }, [propUserName]);

  // Update avatar when avatarUrl prop changes
  useEffect(() => {
    if (avatarUrl) {
      setAvatar(avatarUrl);
    }
  }, [avatarUrl]);

  // Close dropdowns when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setIsProfileOpen(false);
        setIsMobileProfileOpen(false);
      }
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setIsNotificationsOpen(false);
        setIsMobileNotificationsOpen(false);
      }
      if (quickActionsRef.current && !quickActionsRef.current.contains(event.target as Node)) {
        setIsQuickActionsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  // Notifications
  const { data: notifications = [], isSuccess: hasLoadedNotifications } = useNotifications(10);
  const { data: unreadCount = 0 } = useUnreadCount();
  const { mutateAsync: markAllRead } = useMarkAllNotificationsAsRead();
  const notifList = notifications as Notification[];

  // Keep existing notifications silent, then play the supplied tone for each
  // notification that arrives while this authenticated dashboard is open.
  useEffect(() => {
    notificationAudioRef.current = new Audio('/sounds/notification.mp3');
    notificationAudioRef.current.preload = 'auto';

    return () => {
      notificationAudioRef.current?.pause();
      notificationAudioRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!hasLoadedNotifications) return;

    const notificationIds = new Set(notifList.map((notification) => notification.id));
    if (notificationIdsRef.current === null) {
      notificationIdsRef.current = notificationIds;
      return;
    }

    const hasNewNotification = notifList.some(
      (notification) => !notificationIdsRef.current?.has(notification.id),
    );
    notificationIdsRef.current = notificationIds;

    if (hasNewNotification && notificationAudioRef.current) {
      notificationAudioRef.current.currentTime = 0;
      void notificationAudioRef.current.play().catch(() => {
        // Browsers can block sound until a user has interacted with the page.
      });
    }
  }, [hasLoadedNotifications, notifList]);

  return (
    <header 
      className="fixed top-0 left-0 right-0 h-16 bg-white border-b border-gray-200 z-30 flex items-center justify-between px-2 lg:px-6"
    >
      {/* Mobile Left - Menu Button */}
      <div className="flex items-center lg:hidden">
        <button
          onClick={onMenuClick}
          className="p-2 rounded-lg hover:bg-gray-100"
        >
          <Menu className="w-6 h-6 text-gray-600" />
        </button>
      </div>

      {/* Desktop Menu Button - Hidden on mobile */}
      <button
        onClick={onMenuClick}
        className="p-2 rounded-lg hover:bg-gray-100 hidden lg:block"
      >
        <Menu className="w-6 h-6 text-gray-600" />
      </button>

      {/* Search Bar - Desktop */}
      {['super_admin','admin','dev','operator'].includes(userRole) && <div className="hidden lg:flex flex-1 max-w-md" style={{ marginLeft: sidebarCollapsed ? '5rem' : '16rem' }}>
        <form onSubmit={searchInventory} className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search inventory..."
            value={searchText} onChange={e => setSearchText(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20 focus:border-[#0B3C6D] transition-all"
          />
        </form>
      </div>}

      {/* Mobile Right Section - Search, Bell, Profile */}
      <div className="flex items-center gap-1 lg:hidden">
        {/* Mobile Search Toggle */}
        {['super_admin','admin','dev','operator'].includes(userRole) && <button
          onClick={() => {
            setIsMobileSearchOpen(!isMobileSearchOpen);
            setIsMobileNotificationsOpen(false);
            setIsMobileProfileOpen(false);
          }}
          className="p-2 rounded-lg hover:bg-gray-100"
        >
          {isMobileSearchOpen ? (
            <X className="w-5 h-5 text-gray-600" />
          ) : (
            <Search className="w-5 h-5 text-gray-600" />
          )}
        </button>}

        {/* Notifications - Mobile */}
        <div className="relative" ref={notificationsRef}>
          <button
            onClick={() => {
              setIsMobileNotificationsOpen(!isMobileNotificationsOpen);
              setIsMobileSearchOpen(false);
              setIsMobileProfileOpen(false);
            }}
            className="relative p-2 text-gray-600 hover:text-[#0B3C6D] hover:bg-gray-50 rounded-lg transition-colors"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 w-4 h-4 bg-red-500 text-white text-xs font-bold rounded-full flex items-center justify-center">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          <AnimatePresence>
            {isMobileNotificationsOpen && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="fixed left-2 right-2 top-[4.5rem] max-w-sm mx-auto bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50"
              >
                <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
                  <h3 className="font-semibold text-gray-800">Notifications</h3>
                  {unreadCount > 0 && (
                    <span className="text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded-full">{unreadCount} new</span>
                  )}
                </div>
                <div className="max-h-80 overflow-y-auto">
                  {notifList.length === 0 && (
                    <div className="px-4 py-6 text-center text-sm text-gray-500">No notifications</div>
                  )}
                  {notifList.slice(0, 5).map((n) => (
                    <Link key={n.id} href={n.link || '#'} className="block px-4 py-3 hover:bg-gray-50 border-b border-gray-50 last:border-0">
                      <div className="flex items-start gap-3">
                        <div className={`w-2 h-2 mt-2 rounded-full flex-shrink-0 ${
                          n.is_read ? 'bg-gray-300' : 'bg-[#0B3C6D]'
                        }`} />
                        <div className="flex-1 min-w-0">
                          <p className={`text-sm ${n.is_read ? 'text-gray-600' : 'font-medium text-gray-800'}`}>{n.title}</p>
                          <p className="text-xs text-gray-500 mt-0.5 truncate">{n.message}</p>
                          <p className="text-xs text-gray-400 mt-1">{n.created_at ? new Date(n.created_at).toLocaleDateString() : ''}</p>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
                <div className="border-t border-gray-100 flex">
                  {unreadCount > 0 && (
                    <button onClick={() => markAllRead()} className="flex-1 px-4 py-2 text-xs text-center text-[#0B3C6D] hover:bg-gray-50 border-r border-gray-100">
                      Mark All Read
                    </button>
                  )}
                  <Link href="/dashboard/notifications" className="flex-1 px-4 py-2 text-sm text-center text-[#0B3C6D] hover:bg-gray-50">
                    View All
                  </Link>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Profile Dropdown - Mobile */}
        <div className="relative" ref={profileRef}>
          <button
            onClick={() => {
              setIsMobileProfileOpen(!isMobileProfileOpen);
              setIsMobileSearchOpen(false);
              setIsMobileNotificationsOpen(false);
            }}
            className="flex items-center gap-2 py-1.5 hover:bg-gray-50 rounded-lg transition-colors"
          >
            {avatar ? (
                  <img src={avatar} alt="Avatar" className="w-8 h-8 rounded-full object-cover" />
                ) : (
                  <div className="w-8 h-8 bg-gradient-to-br from-[#0B3C6D] to-[#00AEEF] rounded-full flex items-center justify-center">
                    <User className="w-4 h-4 text-white" />
                  </div>
                )}
          </button>

          <AnimatePresence>
            {isMobileProfileOpen && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="fixed left-2 right-2 top-[4.5rem] max-w-sm mx-auto bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50"
              >
                <div className="px-4 py-2 border-b border-gray-100">
                  <p className="text-sm font-medium text-gray-800 capitalize">{userName}</p>
                  <p className="text-xs text-gray-500">{actualRoleLabel}</p>
                </div>
                <Link href="/dashboard/profile" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <User className="w-4 h-4 text-gray-400" />
                  My Profile
                </Link>
                <Link href="/dashboard/settings" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <Settings className="w-4 h-4 text-gray-400" />
                  Settings
                </Link>
                <div className="border-t border-gray-100 mt-1 pt-1">
                  <button
                    onClick={handleLogout}
                    className="flex items-center gap-3 w-full px-4 py-2 text-sm text-red-600 hover:bg-red-50"
                  >
                    <LogOutIcon className="w-4 h-4" />
                    Logout
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Mobile Search Input - Shows when clicked */}
      {isMobileSearchOpen && (
        <div className="absolute top-16 left-0 right-0 bg-white border-b border-gray-200 p-3 lg:hidden z-50">
          <form onSubmit={searchInventory} className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search inventory..."
              value={searchText} onChange={e => setSearchText(e.target.value)}
              autoFocus
              className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20 focus:border-[#0B3C6D]"
            />
          </form>
        </div>
      )}

      {/* Right Section - Desktop */}
      <div className={`hidden lg:flex items-center gap-3`}>
        {/* Quick Actions - Hidden on mobile */}
        <div className="hidden lg:block relative" ref={quickActionsRef}>
          <button
            onClick={() => setIsQuickActionsOpen(!isQuickActionsOpen)}
            className="flex items-center gap-2 px-4 py-2 bg-[#0B3C6D] text-white text-sm font-medium rounded-lg hover:bg-[#0a325a] transition-colors"
          >
            <Plus className="w-4 h-4" />
            Quick Actions
            <ChevronDown className={`w-4 h-4 transition-transform ${isQuickActionsOpen ? 'rotate-180' : ''}`} />
          </button>

          <AnimatePresence>
            {isQuickActionsOpen && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="absolute right-0 top-12 w-56 bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50"
              >
                {['super_admin','admin','dev','operator'].includes(userRole) && <Link href="/dashboard/inventory?action=add" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <Plus className="w-4 h-4 text-[#0B3C6D]" />
                  Add New Tool
                </Link>}
                {['super_admin','admin','dev','operator','field'].includes(userRole) && <Link href="/dashboard/requests" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <User className="w-4 h-4 text-[#00AEEF]" />
                  Tool Requests
                </Link>}
                {['super_admin','admin','operator'].includes(userRole) && <Link href="/dashboard/maintenance?action=schedule" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <Settings className="w-4 h-4 text-[#984307]" />
                  Schedule Maintenance
                </Link>}
                {['super_admin','admin','dev'].includes(userRole) && <Link href="/dashboard/calendar?action=create" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <Plus className="w-4 h-4 text-[#B86B2A]" />
                  Create Meeting
                </Link>}
                {['super_admin','admin','dev'].includes(userRole) && <Link href="/dashboard/reports" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <Plus className="w-4 h-4 text-[#1E6FBE]" />
                  Generate Reports
                </Link>}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Notifications - Desktop */}
        <div className="relative" ref={(el) => { if (el) notificationsRef.current = el; }}>
          <button
            onClick={() => {
              setIsNotificationsOpen(!isNotificationsOpen);
              setIsMobileNotificationsOpen(false);
            }}
            className="relative p-2 text-gray-600 hover:text-[#0B3C6D] hover:bg-gray-50 rounded-lg transition-colors"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 w-4 h-4 bg-red-500 text-white text-xs font-bold rounded-full flex items-center justify-center">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          <AnimatePresence>
            {isNotificationsOpen && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="absolute right-0 top-12 w-80 bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50"
              >
                <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
                  <h3 className="font-semibold text-gray-800">Notifications</h3>
                  {unreadCount > 0 && (
                    <span className="text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded-full">{unreadCount} new</span>
                  )}
                </div>
                <div className="max-h-80 overflow-y-auto">
                  {notifList.length === 0 && (
                    <div className="px-4 py-6 text-center text-sm text-gray-500">No notifications</div>
                  )}
                  {notifList.slice(0, 5).map((n) => (
                    <Link key={n.id} href={n.link || '#'} className="block px-4 py-3 hover:bg-gray-50 border-b border-gray-50 last:border-0">
                      <div className="flex items-start gap-3">
                        <div className={`w-2 h-2 mt-2 rounded-full flex-shrink-0 ${
                          n.is_read ? 'bg-gray-300' : 'bg-[#0B3C6D]'
                        }`} />
                        <div className="flex-1 min-w-0">
                          <p className={`text-sm ${n.is_read ? 'text-gray-600' : 'font-medium text-gray-800'}`}>{n.title}</p>
                          <p className="text-xs text-gray-500 mt-0.5 truncate">{n.message}</p>
                          <p className="text-xs text-gray-400 mt-1">{n.created_at ? new Date(n.created_at).toLocaleDateString() : ''}</p>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
                <div className="border-t border-gray-100 flex">
                  {unreadCount > 0 && (
                    <button onClick={() => markAllRead()} className="flex-1 px-4 py-2 text-xs text-center text-[#0B3C6D] hover:bg-gray-50 border-r border-gray-100">
                      Mark All Read
                    </button>
                  )}
                  <Link href="/dashboard/notifications" className="flex-1 px-4 py-2 text-sm text-center text-[#0B3C6D] hover:bg-gray-50">
                    View All
                  </Link>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Profile Dropdown - Desktop */}
        <div className="relative" ref={(el) => { if (el) profileRef.current = el; }}>
          <button
            onClick={() => {
              setIsProfileOpen(!isProfileOpen);
              setIsMobileProfileOpen(false);
            }}
            className="flex items-center gap-2 lg:pl-3 lg:pr-2 py-1.5 hover:bg-gray-50 rounded-lg transition-colors"
          >
            {avatar ? (
                  <img src={avatar} alt="Avatar" className="w-8 h-8 rounded-full object-cover" />
                ) : (
                  <div className="w-8 h-8 bg-gradient-to-br from-[#0B3C6D] to-[#00AEEF] rounded-full flex items-center justify-center">
                    <User className="w-4 h-4 text-white" />
                  </div>
                )}
            <div className="text-left hidden sm:block">
              <p className="text-sm font-medium text-gray-800 capitalize">{userName}</p>
              <div>
                <p className="text-xs text-gray-500">{actualRoleLabel}</p>
              </div>
            </div>
            <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform hidden sm:block ${isProfileOpen ? 'rotate-180' : ''}`} />
          </button>

          <AnimatePresence>
            {isProfileOpen && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="absolute right-0 top-12 w-56 bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50"
              >
                <div className="px-4 py-2 border-b border-gray-100">
                  <p className="text-sm font-medium text-gray-800 capitalize">{userName}</p>
                  <p className="text-xs text-gray-500">{roleDisplayNames[userRole]}</p>
                </div>
                <Link href="/dashboard/profile" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <User className="w-4 h-4 text-gray-400" />
                  My Profile
                </Link>
                <Link href="/dashboard/settings" className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <Settings className="w-4 h-4 text-gray-400" />
                  Settings
                </Link>
                <div className="border-t border-gray-100 mt-1 pt-1">
                  <button
                    onClick={handleLogout}
                    className="flex items-center gap-3 w-full px-4 py-2 text-sm text-red-600 hover:bg-red-50"
                  >
                    <LogOutIcon className="w-4 h-4" />
                    Logout
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
}
