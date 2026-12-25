import { json, readEdits } from "../../server/lib.js";

export const onRequestGet = async ({ env }) => json(await readEdits(env));
