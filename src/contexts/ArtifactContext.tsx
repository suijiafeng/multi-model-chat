import { createContext, useContext } from 'react';
import type { ArtifactItem } from '../types';

export interface ArtifactContextValue {
  activeArtifactId: string | null;
  openArtifact: ((artifact: ArtifactItem) => void) | null;
  messageId: string;
  isTypingMessage: boolean;
}

export const ArtifactContext = createContext<ArtifactContextValue>({
  activeArtifactId: null,
  openArtifact: null,
  messageId: '',
  isTypingMessage: false,
});

export const useArtifactContext = (): ArtifactContextValue => useContext(ArtifactContext);
