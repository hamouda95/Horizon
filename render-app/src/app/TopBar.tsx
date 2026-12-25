import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  Home as HomeIcon,
  LogOut,
  Menu,
  Plus,
  Settings,
  ShieldCheck,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import type { Home } from '../hooks/household-data';
import type { HouseholdChoice } from '../hooks/useHouseholdData';
import { translateUi } from '../lib/i18n';
import { displayText } from '../lib/text';

// Barre du haut : page courante, alertes de budget, choix du foyer et menu du compte.

export type TopBarAction = 'household' | 'create' | 'join' | 'sharing' | 'profile' | 'settings' | 'security';

export default function TopBar({
  tab,
  setMenu,
  notifications,
  home,
  households,
  selectHousehold,
  firstName,
  email,
  onOpen,
  onSignOut,
}: {
  tab: string;
  setMenu: (open: boolean) => void;
  notifications: ReactNode;
  home: Home | null;
  households: HouseholdChoice[];
  selectHousehold: (id: string) => void;
  firstName: string;
  email: string;
  onOpen: (action: TopBarAction) => void;
  onSignOut: () => void;
}) {
  const [profileOpen, setProfileOpen] = useState(false),
    [householdOpen, setHouseholdOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null),
    householdMenuRef = useRef<HTMLDivElement | null>(null);
  // Un clic ailleurs ou la touche Échap ferme le menu ouvert.
  useEffect(() => {
    if (!profileOpen && !householdOpen) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (profileOpen && !profileMenuRef.current?.contains(target)) setProfileOpen(false);
      if (householdOpen && !householdMenuRef.current?.contains(target)) setHouseholdOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileOpen(false);
        setHouseholdOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileOpen, householdOpen]);
  return (
    <header>
      <button className="mobileMenu" onClick={() => setMenu(true)} aria-label="Menu">
        <Menu />
      </button>
      <div className="crumb">
        Mon espace <span>/</span> <b>{translateUi(tab === 'Banque' ? 'Comptes et avoirs' : tab)}</b>
      </div>
      <div className="headright">
        {notifications}
        <div className="household-menu-wrap" ref={householdMenuRef}>
          <button
            type="button"
            className="header-home household-trigger"
            aria-label="Ouvrir les options du foyer"
            aria-haspopup="menu"
            aria-expanded={householdOpen}
            onClick={() => {
              setHouseholdOpen((open) => !open);
              setProfileOpen(false);
            }}
          >
            <span aria-hidden="true">
              <HomeIcon size={17} />
            </span>
            <div className="household-trigger-label">
              <small>Foyer</small>
              <strong>{displayText(home?.name || 'Mon foyer')}</strong>
            </div>
            <ChevronDown size={14} />
          </button>
          {householdOpen && (
            <div className="household-popover" role="menu">
              <div className="household-popover-head">
                <b>Mes foyers</b>
                <small>Choisissez l’espace à consulter</small>
              </div>
              <div className="household-options">
                {households.length ? (
                  households.map((h) => (
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={h.id === home?.id}
                      className={'household-option ' + (h.id === home?.id ? 'selected' : '')}
                      key={h.id}
                      onClick={() => {
                        selectHousehold(h.id);
                        setHouseholdOpen(false);
                      }}
                    >
                      <span className="household-option-copy">
                        <b>{displayText(h.name)}</b>
                        <small>{h.role === 'owner' ? 'Propriétaire' : 'Membre'}</small>
                      </span>
                      {h.id === home?.id && <Check size={16} />}
                    </button>
                  ))
                ) : (
                  <p className="household-options-empty">Créez un foyer ou rejoignez celui d’un proche.</p>
                )}
              </div>
              <div className="household-actions">
                <button
                  type="button"
                  role="menuitem"
                  disabled={Boolean(home && home.role !== 'owner')}
                  title={displayText(
                    home?.role === 'member' ? 'Seul le propriétaire peut modifier ce foyer.' : undefined,
                  )}
                  onClick={() => {
                    setHouseholdOpen(false);
                    onOpen('household');
                  }}
                >
                  <Settings size={16} />
                  <span>{home ? 'Gérer le foyer' : 'Configurer mon foyer'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!home}
                  onClick={() => {
                    setHouseholdOpen(false);
                    onOpen('sharing');
                  }}
                >
                  <UserPlus size={16} />
                  <span>{home?.role === 'member' ? 'Quitter ce foyer' : 'Inviter un proche'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setHouseholdOpen(false);
                    onOpen('create');
                  }}
                >
                  <Plus size={16} />
                  <span>Créer un autre foyer</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setHouseholdOpen(false);
                    onOpen('join');
                  }}
                >
                  <UsersRound size={16} />
                  <span>Rejoindre un foyer</span>
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="profile-wrap">
          <button
            type="button"
            className="avatar profile-button"
            aria-label="Ouvrir le menu du compte"
            aria-expanded={profileOpen}
            onClick={() => {
              setProfileOpen((open) => !open);
              setHouseholdOpen(false);
            }}
          >
            {(firstName || email || 'H').charAt(0).toUpperCase()}
          </button>
          <span className="greeting">Bienvenue{firstName ? ' ' + firstName : ''}</span>
          {profileOpen && (
            <div className="profile-menu" ref={profileMenuRef}>
              <button
                onClick={() => {
                  setProfileOpen(false);
                  onOpen('profile');
                }}
              >
                Mon profil
              </button>
              <button
                onClick={() => {
                  setProfileOpen(false);
                  onOpen('settings');
                }}
              >
                <Settings size={15} /> Paramètres
              </button>
              <button
                onClick={() => {
                  setProfileOpen(false);
                  onOpen('security');
                }}
              >
                <ShieldCheck size={15} /> Sécurité
              </button>
              <button
                onClick={() => {
                  setProfileOpen(false);
                  onSignOut();
                }}
              >
                <LogOut size={15} /> Se déconnecter
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
