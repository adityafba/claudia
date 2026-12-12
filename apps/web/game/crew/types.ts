import type { ClassColorKey } from "../types";

export interface PersonaListItemDto {
  id: string;
  name: string;
  rolePack?: string;
  summary?: string;
  jobs?: number;
  agents?: number;
  ok: boolean;
  error?: string;
}

export interface PersonaAgentSpecDto {
  id: string;
  name: string;
  description: string;
  instructions?: string;
  profiles?: string[];
}

export interface PersonaJobSpecDto {
  id: string;
  title: string;
  agent?: string;
  schedule?: string;
  enabled?: boolean;
}

export interface PersonaProfileSpecDto {
  id: string;
  label: string;
}

export interface PersonaDetailDto {
  id: string;
  spec: {
    id: string;
    name: string;
    role_pack: string;
    summary?: string;
    agents?: PersonaAgentSpecDto[];
    jobs?: PersonaJobSpecDto[];
    browser_profiles?: PersonaProfileSpecDto[];
  } | null;
  error: string | null;
}

export interface CrewStationRef {
  id: string;
  label: string;
}

export interface CrewMissionRef {
  id: string;
  title: string;
  enabled: boolean;
  schedule: string | null;
}

export interface CrewMemberCard {
  /** Kunci unik kartu (`<personaId>:<agentId>`). */
  key: string;
  id: string;
  name: string;
  description: string;
  personaId: string;
  personaName: string;
  rolePack: string;
  colorKey: ClassColorKey;
  stations: CrewStationRef[];
  missions: CrewMissionRef[];
}

export interface PortraitSatellite {
  cx: number;
  cy: number;
  r: number;
  bright: boolean;
}

export interface CrewPortraitSpec {
  seed: number;
  variant: 0 | 1 | 2 | 3;
  rotationDeg: number;
  orbitTiltA: number;
  orbitTiltB: number;
  ringRadii: number[];
  ringDash: string | null;
  corePoints: string;
  coreRadius: number;
  spokes: { x1: number; y1: number; x2: number; y2: number }[];
  satellites: PortraitSatellite[];
}
