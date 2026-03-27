"use client";

// Pimlico Account Abstraction setup placeholder
// In production, import from 'permissionless' package

export const PIMLICO_API_KEY = process.env.NEXT_PUBLIC_PIMLICO_API_KEY || "";

export const BUNDLER_URL = PIMLICO_API_KEY
  ? `https://api.pimlico.io/v2/56/rpc?apikey=${PIMLICO_API_KEY}`
  : "";

export const PAYMASTER_URL = PIMLICO_API_KEY
  ? `https://api.pimlico.io/v2/56/rpc?apikey=${PIMLICO_API_KEY}`
  : "";
