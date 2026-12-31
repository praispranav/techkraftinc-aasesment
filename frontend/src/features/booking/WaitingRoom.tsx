export function WaitingRoom({ position, onLeave }: { position: number; onLeave: () => void }) {
  return (
    <section className="card narrow" role="status">
      <h1>You're in the queue</h1>
      <p>Many people are booking right now. Keep this page open and we'll continue for you.</p>
      <p>Your place: <strong className="mono">{position}</strong></p>
      <button className="secondary" onClick={onLeave}>Leave the queue</button>
    </section>
  );
}
