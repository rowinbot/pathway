import { IRouter, Router } from "express";

export abstract class BaseRouter {
  protected readonly router: Router;
  protected readonly basePath: string;

  constructor(basePath: string) {
    this.router = Router();
    this.basePath = basePath;
  }

  public attach(attachToRouter: IRouter): void {
    attachToRouter.use(this.basePath, this.router);
  }
}
