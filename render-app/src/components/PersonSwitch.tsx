import { displayText } from '../lib/text';

/** Household as a whole, or one of its members. Hidden while a single person holds accounts. */
export default function PersonSwitch({
  people,
  value,
  onChange,
}: {
  people: { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  if (people.length < 2) return null;
  return (
    <div className="person-switch" role="group" aria-label="Vue">
      {[{ id: '', name: 'Foyer' }, ...people].map((p) => (
        <button
          key={p.id}
          type="button"
          className={p.id === value ? 'selected' : ''}
          aria-pressed={p.id === value}
          onClick={() => onChange(p.id)}
        >
          {p.id ? displayText(p.name.split(' ')[0]) : 'Foyer'}
        </button>
      ))}
    </div>
  );
}
