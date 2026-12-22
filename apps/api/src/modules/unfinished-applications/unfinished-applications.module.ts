import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { UnfinishedApplicationsController } from "./unfinished-applications.controller";
import { UnfinishedApplicationsService } from "./unfinished-applications.service";

@Module({
  imports: [AuthModule], // JwtService for JwtAuthGuard
  controllers: [UnfinishedApplicationsController],
  providers: [UnfinishedApplicationsService],
})
export class UnfinishedApplicationsModule {}
