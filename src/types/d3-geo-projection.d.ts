// Minimal type declarations for the parts of d3-geo-projection that the Map Projection Explorer
// uses. The package ships no types and @types/d3-geo-projection is not available, so only these
// six factories are declared — each returns an ordinary d3-geo projection.
declare module 'd3-geo-projection' {
  import type { GeoProjection } from 'd3-geo';

  /** A cylindrical equal-area projection with an adjustable standard parallel (Gall–Peters at 45°). */
  export interface GeoCylindricalEqualAreaProjection extends GeoProjection {
    parallel(): number;
    parallel(degrees: number): this;
  }

  export function geoRobinson(): GeoProjection;
  export function geoMollweide(): GeoProjection;
  export function geoWinkel3(): GeoProjection;
  export function geoSinusoidal(): GeoProjection;
  export function geoCylindricalEqualArea(): GeoCylindricalEqualAreaProjection;
  export function geoInterruptedHomolosine(): GeoProjection;
}
