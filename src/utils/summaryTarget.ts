import { isImageGenerationModel } from '../../shared/llmProtocol';
import type { ModelGroup } from '../hooks/useAvailableModels';
import type { ChatTarget } from '../types';

export interface ResolvedSummaryTarget {
  target: ChatTarget;
  useLocal: boolean;
}

/**
 * Resolve a text-capable model for context summarization.
 * When the active model is an image-generation model, prefer a chat model from
 * the same provider, then from any configured provider; fall back to local
 * extractive summarization only if no chat-capable model exists.
 */
export function resolveSummaryTarget({
  currentTarget,
  usableGroups,
  flatModels,
}: {
  currentTarget: ChatTarget;
  usableGroups: readonly ModelGroup[] | null;
  flatModels: readonly string[] | null;
}): ResolvedSummaryTarget {
  if (currentTarget.model && !isImageGenerationModel(currentTarget.model)) {
    return { target: currentTarget, useLocal: false };
  }

  if (usableGroups?.length) {
    const currentGroup = usableGroups.find((g) => g.id === currentTarget.profileId);
    const orderedGroups = currentGroup
      ? [currentGroup, ...usableGroups.filter((g) => g.id !== currentGroup.id)]
      : usableGroups;

    for (const group of orderedGroups) {
      const preferred =
        group.model && group.displayModels.includes(group.model) && !isImageGenerationModel(group.model)
          ? group.model
          : group.displayModels.find((m) => !isImageGenerationModel(m));
      if (preferred) {
        return {
          target: {
            ...currentTarget,
            profileId: group.id,
            model: preferred,
          },
          useLocal: false,
        };
      }
    }
  }

  const flatChat = flatModels?.find((m) => !isImageGenerationModel(m));
  if (flatChat) {
    return {
      target: { ...currentTarget, model: flatChat },
      useLocal: false,
    };
  }

  return { target: currentTarget, useLocal: true };
}
