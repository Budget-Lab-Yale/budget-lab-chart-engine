// The 50 states and DC, and how a data row's key finds its state. They live in spec/us-states.ts,
// since spec validation reads them too (a `map.labels` state) and src/spec/* must not import
// src/engine/*; re-exported here for the engine.
export { US_STATES, matchState, type UsState } from "../spec/us-states";
