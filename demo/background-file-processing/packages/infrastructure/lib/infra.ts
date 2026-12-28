import { loadInfraState } from "./state.js";

const state = loadInfraState();

export const postgresConnectionURI = state.postgresConnectionURI;
export const redisConnectionURI = state.redisConnectionURI;
export const postgresDockerHostURI = state.postgresDockerHostURI;
export const redisDockerHostURI = state.redisDockerHostURI;
export const s3ConnectionURI = state.s3ConnectionURI;