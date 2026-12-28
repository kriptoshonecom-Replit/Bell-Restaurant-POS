import { Router, type IRouter } from "express";
import authRouter from "./auth";
import healthRouter from "./health";
import manageRouter from "./manage";
import menuRouter from "./menu";
import officeRouter from "./office";
import posRouter from "./pos";
import terminalRouter from "./terminal";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(manageRouter);
router.use(officeRouter);
router.use(menuRouter);
router.use(posRouter);
router.use(terminalRouter);

export default router;
