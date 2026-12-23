import { fail } from "../../../server/lib.js";

// Runs after ../_middleware.js, which has checked the session and the origin.
export const onRequest = ({ data, next }) => (data.user.admin ? next() : fail(403, "管理者だけが使えます"));
