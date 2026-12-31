export type View = 'book' | 'tickets';

interface Props {
  view: View;
  phone: string | null;
  onGo: (view: View) => void;
  onLogin: () => void;
  onLogout: () => void;
}

export function Header({ view, phone, onGo, onLogin, onLogout }: Props) {
  return (
    <header className="top">
      <button className="brand" onClick={() => onGo('book')}>RoundStage</button>
      <nav>
        <button aria-current={view === 'book' ? 'page' : undefined} onClick={() => onGo('book')}>Tickets</button>
        {phone ? (
          <>
            <button aria-current={view === 'tickets' ? 'page' : undefined} onClick={() => onGo('tickets')}>My tickets</button>
            <button onClick={onLogout} title={phone}>Log out</button>
          </>
        ) : (
          <button onClick={onLogin}>Log in</button>
        )}
      </nav>
    </header>
  );
}
