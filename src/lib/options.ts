import { createContext, useContext } from "react";

/** Render options shared by all scenes, set once by StyledVideo. */
export const PlaceholdersContext = createContext(true);
export const usePlaceholders = (): boolean => useContext(PlaceholdersContext);
