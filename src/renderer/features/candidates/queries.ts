import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
export const useCandidates = () =>
  useQuery({ queryKey: ["candidates"], queryFn: () => api.getCandidates() });

export const useRecommendations = () =>
  useQuery({ queryKey: ["recommendations"], queryFn: () => api.getRecommendations() });
