import { createContext, useContext } from 'react';

export const ArtifactContext = createContext({
  activeArtifactId: null,
  openArtifact: null,
  messageId: '',
  isTypingMessage: false,
});

export const useArtifactContext = () => useContext(ArtifactContext);
