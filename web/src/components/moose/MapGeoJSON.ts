import { createElement, type ComponentProps } from 'react';
import { Source as NativeSource, Layer as NativeLayer } from 'react-map-gl/maplibre';

// The preview annotates JSX with editor data-* props. MapLibre validates every
// source/layer property, so never forward editor annotations into its style.
function geographicProps<T extends object>(props: T): T {
  return Object.fromEntries(Object.entries(props).filter(([key]) => !key.startsWith('data-'))) as T;
}
export function Source(props: ComponentProps<typeof NativeSource>) {
  return createElement(NativeSource, geographicProps(props));
}
export function Layer(props: ComponentProps<typeof NativeLayer>) {
  return createElement(NativeLayer, geographicProps(props));
}