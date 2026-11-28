import { useEffect, useState } from 'preact/hooks';
import { suggestCities } from '../../lib/tools/places';

interface Props {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Marks the field invalid; the caller shows the message. */
  invalid?: boolean;
}

const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

/**
 * A city-or-coordinates input with suggestions and "Use my location". The position comes from
 * the browser's own geolocation, after its permission prompt; the site sends it nowhere.
 */
export function PlaceField({ id, label, value, onChange, invalid = false }: Props) {
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // What to narrow the list by: only what has been typed since it opened, so reopening shows every city.
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const listId = `${id}-cities`;
  const matches = open ? suggestCities(query) : [];
  const expanded = matches.length > 0;

  useEffect(() => {
    if (active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const show = () => {
    if (open) return;
    setQuery('');
    setActive(-1);
    setOpen(true);
  };

  const choose = (label: string) => {
    onChange(label);
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return show();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (matches.length === 0 ? -1 : i < 0 && by < 0 ? matches.length - 1 : (i + by + matches.length) % matches.length));
    } else if (event.key === 'Enter' && expanded) {
      const city = matches[active < 0 ? 0 : active];
      if (!city) return;
      event.preventDefault();
      choose(city.label);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  };

  const locate = () => {
    setLocationError(null);
    if (!navigator.geolocation) {
      setLocationError('This browser cannot report a location. Type a city or coordinates instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        onChange(`${position.coords.latitude.toFixed(4)}, ${position.coords.longitude.toFixed(4)}`);
      },
      (error) => {
        setLocating(false);
        setLocationError(
          error.code === PERMISSION_DENIED
            ? 'Location permission was refused. Allow it in the address bar, or type a city or coordinates.'
            : error.code === TIMEOUT
              ? 'Finding your location took too long. Try again, or type a city or coordinates.'
              : 'Your location is not available. Type a city or coordinates instead.'
        );
      },
      { timeout: 10_000, maximumAge: 600_000 }
    );
  };

  return (
    <div class="field">
      <label class="field__label" for={id}>
        <span>{label}</span>
      </label>
      <div style="display:flex;flex-wrap:wrap;gap:var(--space-2)">
        <div class="place-box">
          <input
            id={id}
            class="input"
            type="text"
            role="combobox"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
            value={value}
            autocomplete="off"
            spellcheck={false}
            aria-invalid={invalid}
            placeholder="A city, or latitude, longitude"
            onInput={(event) => {
              const typed = (event.target as HTMLInputElement).value;
              setLocationError(null);
              setQuery(typed);
              setActive(-1);
              setOpen(true);
              onChange(typed);
            }}
            // Selecting everything on focus lets typing replace the previous place.
            onFocus={(event) => {
              (event.target as HTMLInputElement).select();
              show();
            }}
            onClick={show}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
          />
          {/* Pressing in the list must not take focus from the input, or it would close first. */}
          <ul id={listId} class="place-list" role="listbox" aria-label="City suggestions" hidden={!expanded} onMouseDown={(event) => event.preventDefault()}>
            {matches.map((c, i) => (
              <li key={c.label} id={`${listId}-${i}`} role="option" aria-selected={i === active} onClick={() => choose(c.label)}>
                {c.label}
              </li>
            ))}
          </ul>
        </div>
        <button type="button" class="btn" onClick={locate} disabled={locating} title="Your browser asks permission first; the position stays on this device">
          <span aria-hidden="true">⌖</span> {locating ? 'Locating…' : 'Use my location'}
        </button>
      </div>
      {locationError && (
        <p class="msg msg--warning" role="alert">
          <span class="msg__icon" aria-hidden="true">
            !
          </span>
          <span>{locationError}</span>
        </p>
      )}
      <style>{`
        .place-box { position: relative; flex: 1 1 16rem; }
        .place-box .input { width: 100%; }
        .place-list { position: absolute; z-index: 20; top: 100%; left: 0; right: 0; max-height: 15rem; overflow-y: auto; margin: 4px 0 0; padding: var(--space-1) 0; list-style: none; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: 0 8px 24px rgb(0 0 0 / 0.18); }
        .place-list li { margin: 0; padding: var(--space-1) var(--space-3); cursor: pointer; font-size: var(--text-sm); }
        .place-list li:hover, .place-list li[aria-selected='true'] { background: var(--surface-2); }
      `}</style>
    </div>
  );
}
