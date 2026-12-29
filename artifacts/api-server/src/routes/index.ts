import { Router, type IRouter } from "express";
import authRouter from "./auth";
import guestsRouter from "./guests";
import healthRouter from "./health";
import manageRouter from "./manage";
import providersRouter from "./providers";
import menuRouter from "./menu";
import officeRouter from "./office";
import posRouter from "./pos";
import terminalRouter from "./terminal";
import webRouter from "./web";
import storageRouter from "./storage";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(manageRouter);
router.use(providersRouter);
router.use(officeRouter);
router.use(menuRouter);
router.use(posRouter);
router.use(guestsRouter);
router.use(webRouter);
router.use(storageRouter);
router.use(terminalRouter);

export default router;
