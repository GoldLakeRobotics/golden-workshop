// Records as schema version 2 (app 0.3.0) writes them. Never edit: add a new fixture per version.
import { V1_ROBOT } from './fixtures-v1'

export const V2_ROBOT = { ...V1_ROBOT, coverImageId: null as string | null }
