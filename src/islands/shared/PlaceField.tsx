import { useState } from 'preact/hooks';
import { CITIES } from '../../lib/tools/places';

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
        <input
          id={id}
          class="input"
          style="flex:1 1 16rem"
          type="text"
          list={`${id}-cities`}
          value={value}
          autocomplete="off"
          spellcheck={false}
          aria-invalid={invalid}
          placeholder="A city, or latitude, longitude"
          onInput={(event) => {
            setLocationError(null);
            onChange((event.target as HTMLInputElement).value);
          }}
          // Selecting everything on focus makes the suggestions show the whole list again.
          onFocus={(event) => (event.target as HTMLInputElement).select()}
        />
        <button type="button" class="btn" onClick={locate} disabled={locating} title="Your browser asks permission first; the position stays on this device">
          <span aria-hidden="true">⌖</span> {locating ? 'Locating…' : 'Use my location'}
        </button>
      </div>
      <datalist id={`${id}-cities`}>
        {CITIES.map((c) => (
          <option key={c.label} value={c.label} />
        ))}
      </datalist>
      {locationError && (
        <p class="msg msg--warning" role="alert">
          <span class="msg__icon" aria-hidden="true">
            !
          </span>
          <span>{locationError}</span>
        </p>
      )}
    </div>
  );
}
