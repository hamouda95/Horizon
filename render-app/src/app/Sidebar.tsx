import { useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { ChevronDown as DownIcon, ChevronUp, GripVertical, Sparkles, X } from 'lucide-react';
import { supabase } from '../lib/client';
import { translateUi } from '../lib/i18n';
import { displayText } from '../lib/text';
import { moveNavigation, navigationSections, normalizeNavigation, pageRegistry } from './navigation';

// Menu de gauche : pages, ordre personnalisable et largeur réglable. L'ordre est enregistré sur le compte, la
// largeur sur l'appareil.

/** Réglages du menu, séparés du rendu car la coquille de l'app a besoin de la largeur. */
export function useSidebar(user: User, setError: (message: string) => void) {
  const sidebarKey = `horizon.sidebarWidth.${user.id}`;
  const [sidebarWidth, setSidebarWidth] = useState(() => {
      try {
        const saved = localStorage.getItem(sidebarKey);
        const value = saved === null ? 224 : Number(saved);
        return Number.isFinite(value) && value >= 200 && value <= 420 ? value : 248;
      } catch {
        return 224;
      }
    }),
    [resizingSidebar, setResizingSidebar] = useState(false);
  const sidebarWidthRef = useRef(sidebarWidth);
  function changeSidebarWidth(value: number, persist = false) {
    const next = Math.max(200, Math.min(420, Math.round(value)));
    sidebarWidthRef.current = next;
    setSidebarWidth(next);
    if (persist) {
      try {
        localStorage.setItem(sidebarKey, String(next));
      } catch {
        /* affichage valable pour cette session */
      }
    }
  }
  const [navOrder, setNavOrder] = useState(() => normalizeNavigation(user.user_metadata.navigation_order)),
    [dragName, setDragName] = useState<string | null>(null),
    [dropName, setDropName] = useState<string | null>(null);
  const navOrderRef = useRef(navOrder),
    navSaveQueue = useRef<Promise<void>>(Promise.resolve());
  function reorderNav(from: string, to: string) {
    const next = moveNavigation(navOrderRef.current, from, to);
    if (next === navOrderRef.current) return;
    navOrderRef.current = next;
    setNavOrder(next);
    navSaveQueue.current = navSaveQueue.current
      .catch(() => {})
      .then(async () => {
        const { error: err } = await supabase.auth.updateUser({ data: { navigation_order: next } });
        if (err) throw err;
      })
      .catch(() => {
        setError('L’ordre du menu a changé ici, mais n’a pas pu être enregistré sur votre compte.');
      });
  }
  function pointerTarget(x: number, y: number) {
    return document.elementFromPoint(x, y)?.closest('[data-nav-name]')?.getAttribute('data-nav-name') || null;
  }
  const [navigationEditing, setNavigationEditing] = useState(false),
    [moreNavigation, setMoreNavigation] = useState(false);
  const orderedNav = navOrder
    .map((n) => pageRegistry.find((page) => page.name === n))
    .filter((page): page is (typeof pageRegistry)[number] => Boolean(page));
  const navGroups = navigationSections
    .map((section) => {
      const pages: readonly string[] = section.pages;
      return { label: section.label, items: orderedNav.filter((page) => pages.includes(page.name)) };
    })
    .filter((group) => group.items.length > 0);
  return {
    sidebarWidth,
    resizingSidebar,
    setResizingSidebar,
    sidebarWidthRef,
    changeSidebarWidth,
    dragName,
    setDragName,
    dropName,
    setDropName,
    reorderNav,
    pointerTarget,
    navigationEditing,
    setNavigationEditing,
    moreNavigation,
    setMoreNavigation,
    navGroups,
  };
}

export default function Sidebar({
  state,
  tab,
  setTab,
  menu,
  setMenu,
  onSignOut,
}: {
  state: ReturnType<typeof useSidebar>;
  tab: string;
  setTab: (page: string) => void;
  /** Menu ouvert, sur petit écran. */
  menu: boolean;
  setMenu: (open: boolean) => void;
  onSignOut: () => void;
}) {
  const {
    sidebarWidth,
    setResizingSidebar,
    sidebarWidthRef,
    changeSidebarWidth,
    dragName,
    setDragName,
    dropName,
    setDropName,
    reorderNav,
    pointerTarget,
    navigationEditing,
    setNavigationEditing,
    moreNavigation,
    setMoreNavigation,
    navGroups,
  } = state;
  return (
    <aside id="horizon-sidebar" className={menu ? 'sidebar open' : 'sidebar'}>
      <div className="brand">
        <div className="brandmark">
          h<span>.</span>
        </div>
        <div>
          <b>horizon</b>
          <small>Mon budget foyer</small>
        </div>
        <button className="closeMenu" onClick={() => setMenu(false)} aria-label="Fermer">
          <X />
        </button>
      </div>
      <nav aria-label="Pages">
        {navGroups
          .filter((group) => group.label !== 'OUTILS' || moreNavigation || navigationEditing)
          .map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="navlabel">{translateUi(displayText(group.label))}</div>
              {group.items.map(({ name: n, icon: Icon }, index) => (
                <div
                  key={n}
                  data-nav-name={n}
                  className={
                    'nav-item ' +
                    (dragName === n ? 'dragging ' : '') +
                    (dropName === n && dragName !== n ? 'drop-target' : '')
                  }
                >
                  <button
                    type="button"
                    className="nav-grip"
                    aria-label={displayText('Déplacer ' + n + ' ; utilisez les flèches pour réorganiser')}
                    title="Maintenez et déplacez"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDragName(n);
                      setDropName(n);
                    }}
                    onPointerMove={(e) => {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        setDropName(pointerTarget(e.clientX, e.clientY));
                      }
                    }}
                    onPointerUp={(e) => {
                      const target = pointerTarget(e.clientX, e.clientY);
                      setDragName(null);
                      setDropName(null);
                      if (target) reorderNav(n, target);
                    }}
                    onPointerCancel={() => {
                      setDragName(null);
                      setDropName(null);
                    }}
                  >
                    <GripVertical size={14} />
                  </button>
                  <button
                    type="button"
                    aria-current={tab === n ? 'page' : undefined}
                    className={'nav-page ' + (tab === n ? 'active' : '')}
                    onClick={() => {
                      setTab(n);
                      setMenu(false);
                    }}
                  >
                    <Icon size={18} />
                    <span>{translateUi(n === 'Banque' ? 'Comptes et avoirs' : n)}</span>
                  </button>
                  <div className="nav-moves">
                    <button
                      type="button"
                      disabled={index === 0}
                      aria-label={displayText('Monter ' + n)}
                      title="Monter"
                      onClick={() => reorderNav(n, group.items[index - 1].name)}
                    >
                      <ChevronUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={index === group.items.length - 1}
                      aria-label={displayText('Descendre ' + n)}
                      title="Descendre"
                      onClick={() => reorderNav(n, group.items[index + 1].name)}
                    >
                      <DownIcon size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        <button
          className="nav-more"
          onClick={() => setMoreNavigation((v) => !v)}
          aria-expanded={moreNavigation}
        >
          {moreNavigation ? 'Masquer les outils' : 'Outils et réglages'}
        </button>
        <button className="nav-customize" onClick={() => setNavigationEditing((v) => !v)}>
          {navigationEditing ? 'Terminer la personnalisation' : 'Personnaliser le menu'}
        </button>
      </nav>
      <div className="sidebottom">
        <div className="tipicon">
          <Sparkles size={17} />
        </div>
        <strong>Un peu plus de clarté, chaque jour.</strong>
        <p>Votre espace pour avancer sereinement, ensemble.</p>
      </div>
      <div className="account">
        <div className="avatar">H</div>
        <div>
          <b>Votre espace</b>
          <small>Compte personnel</small>
        </div>
        <button className="logout" onClick={onSignOut}>
          Déconnexion
        </button>
      </div>
      <div
        className="sidebar-resize-handle"
        role="separator"
        aria-label="Largeur du panneau de navigation"
        aria-orientation="vertical"
        aria-controls="horizon-sidebar"
        aria-valuemin={200}
        aria-valuemax={420}
        aria-valuenow={sidebarWidth}
        tabIndex={0}
        title="Faire glisser pour redimensionner ; double-cliquer pour réinitialiser"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setResizingSidebar(true);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) changeSidebarWidth(e.clientX);
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            changeSidebarWidth(e.clientX, true);
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          setResizingSidebar(false);
        }}
        onPointerCancel={() => setResizingSidebar(false)}
        onDoubleClick={() => changeSidebarWidth(224, true)}
        onKeyDown={(e) => {
          let next = sidebarWidthRef.current;
          if (e.key === 'ArrowLeft') next -= 16;
          else if (e.key === 'ArrowRight') next += 16;
          else if (e.key === 'Home') next = 200;
          else if (e.key === 'End') next = 420;
          else return;
          e.preventDefault();
          changeSidebarWidth(next, true);
        }}
      />
    </aside>
  );
}
