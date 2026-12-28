import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CatalogController } from "./catalog.controller";
import { AdminCatalogController } from "./admin-catalog.controller";
import { AdminPriceSuggestionsController } from "./admin-price-suggestions.controller";
import { BundlesService } from "./bundles.service";
import { CatalogService } from "./catalog.service";
import { PriceSuggestionsService } from "./price-suggestions.service";

@Module({
  imports: [AuthModule], // for JwtService, used by JwtAuthGuard
  controllers: [CatalogController, AdminCatalogController, AdminPriceSuggestionsController],
  providers: [CatalogService, BundlesService, PriceSuggestionsService],
})
export class CatalogModule {}
