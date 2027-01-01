import React, { useEffect, useState } from 'react';
import Sidebar from './components/Sidebar';
import DashboardView from './views/DashboardView';
import FleetView from './views/FleetView';
import TripsView from './views/TripsView';
import FinancialsView from './views/FinancialsView';
import MaintenanceView from './views/MaintenanceView';
import RentalsView from './views/RentalsView';
import ChallansView from './views/ChallansView';
import { MenuIcon, LogoIcon } from './components/icons';

import CustomersView from './views/CustomersView';
import DriversView from './views/DriversView';
import SettingsView from './views/SettingsView';
import ImportView from './views/ImportView';
import VehicleROIView from './views/VehicleROIView';
import UsersView from './views/UsersView';
import LoginView from './views/LoginView';
import { AppUser, UserRole } from './types';
import { getStoredSession, setStoredSession, getSelectedUserFilter, setSelectedUserFilter } from './services/auth';
import { getUsers } from './services/api';
import { Toaster } from 'react-hot-toast';
import { AIVoiceAssistant } from './components/AIVoiceAssistant';
import { AIChatbot } from './components/AIChatbot';
type View = 'dashboard' | 'fleet' | 'trips' | 'financials' | 'maintenance' | 'rentals' | 'customers' | 'affiliated' | 'drivers' | 'challans' | 'settings' | 'import' | 'roi' | 'users';

const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<AppUser | null>(() => getStoredSession());
  const [currentView, setCurrentView] = useState<View>('dashboard');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [allUsers, setAllUsers] = useState<AppUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>(() => getSelectedUserFilter() || '');
  const [filterVersion, setFilterVersion] = useState(0);

  useEffect(() => {
    if (currentUser?.role === UserRole.MasterAdmin) {
      getUsers().then(setAllUsers).catch(console.error);
    } else {
      setAllUsers([]);
    }
  }, [currentUser, currentView]);

  const handleUserFilterChange = (userId: string) => {
    setSelectedUserId(userId);
    setSelectedUserFilter(userId || null);
    setFilterVersion((v) => v + 1);
  };

  const handleLogin = (user: AppUser) => {
    setStoredSession(user);
    setCurrentUser(user);
    if (user.role !== UserRole.MasterAdmin) {
      setSelectedUserId('');
      setSelectedUserFilter(null);
    }
  };

  const handleLogout = () => {
    setStoredSession(null);
    setCurrentUser(null);
    setSelectedUserId('');
    setCurrentView('dashboard');
  };

  if (!currentUser) {
    return (
      <>
        <Toaster position="top-right" />
        <LoginView onLogin={handleLogin} />
      </>
    );
  }

  const renderView = () => {
    switch (currentView) {
      case 'dashboard':
        return <DashboardView setCurrentView={setCurrentView} />;
      case 'fleet':
        return <FleetView />;
      case 'trips':
        return <TripsView />;
      case 'financials':
        return <FinancialsView />;
      case 'rentals':
        return <RentalsView />;
      case 'maintenance':
        return <MaintenanceView />;
      case 'challans':
        return <ChallansView />;
      case 'customers':
        return <CustomersView />;
      case 'affiliated':
        return <CustomersView mode="affiliated" />;
      case 'drivers':
        return <DriversView />;
      case 'settings':
        return <SettingsView />;
      case 'import':
        return <ImportView />;
      case 'roi':
        return <VehicleROIView />;
      case 'users':
        return <UsersView currentUser={currentUser} onCurrentUserUpdated={handleLogin} />;
      default:
        return <DashboardView setCurrentView={setCurrentView} />;
    }
  };

  return (
    <div className="flex h-screen bg-slate-50 font-sans text-slate-800 overflow-hidden">
      <Toaster position="top-right" />
      <Sidebar
        currentView={currentView}
        setCurrentView={setCurrentView}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        currentUser={currentUser}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Header */}
        <header className="lg:hidden bg-white border-b h-16 flex items-center justify-between px-4 shrink-0">
          <div className="flex items-center">
            <LogoIcon className="h-8 w-auto text-indigo-600" />
            <span className="ml-2 font-bold text-lg">FleetOps</span>
          </div>
          <button
            onClick={() => setIsSidebarOpen(true)}
            className="p-2 rounded-md text-slate-500 hover:bg-slate-100"
          >
            <MenuIcon />
          </button>
        </header>

        {/* Master Admin Global User Filter Bar */}
        {currentUser.role === UserRole.MasterAdmin && (
          <div className="bg-white border-b border-slate-200 px-4 md:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="text-xs font-semibold text-slate-500">
              Master Admin — Filter &amp; assign records by user
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">User:</label>
              <select
                value={selectedUserId}
                onChange={(e) => handleUserFilterChange(e.target.value)}
                className="text-sm font-semibold bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer"
              >
                <option value="">All Users</option>
                {allUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto" key={`${currentView}-${filterVersion}`}>
            {renderView()}
          </div>
        </main>
      </div>
      
      <AIChatbot />
      <AIVoiceAssistant />
    </div>
  );
};

export default App;