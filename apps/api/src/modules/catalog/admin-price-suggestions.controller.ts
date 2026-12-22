import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { CurrentStaff, type AuthenticatedStaff } from "../../common/decorators/current-staff.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import {
  applyPriceSuggestionSchema, priceObservationImportSchema, priceObservationSchema, priceSuggestionPoliciesSchema,
  type PriceObservationImportInput, type PriceObservationInput, type PriceSuggestionPoliciesInput,
} from "./dto/price-suggestions.dto";
import { PriceSuggestionsService } from "./price-suggestions.service";

// Same access as catalog pricing: admin and super_admin only.
@ApiTags("catalog")
@ApiBearerAuth()
@Controller("admin/catalog")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("super_admin", "admin")
export class AdminPriceSuggestionsController {
  constructor(private readonly service: PriceSuggestionsService) {}

  @Get("price-suggestions")
  list() { return this.service.list(); }

  @Get("price-suggestions/policy")
  policy() { return this.service.policies(); }

  @Put("price-suggestions/policy")
  savePolicy(@Body(new ZodValidationPipe(priceSuggestionPoliciesSchema)) body: PriceSuggestionPoliciesInput) {
    return this.service.savePolicies(body);
  }

  @Post("price-suggestions/:productId/apply")
  apply(@Param("productId", ParseUUIDPipe) productId: string,
    @Body(new ZodValidationPipe(applyPriceSuggestionSchema)) body: { expectedPriceNaira: number }) {
    return this.service.apply(productId, body.expectedPriceNaira);
  }

  @Post("price-observations")
  addObservation(@Body(new ZodValidationPipe(priceObservationSchema)) body: PriceObservationInput, @CurrentStaff() staff: AuthenticatedStaff) {
    return this.service.addObservation(body, staff.staffId);
  }

  @Post("price-observations/import")
  importObservations(@Body(new ZodValidationPipe(priceObservationImportSchema)) body: PriceObservationImportInput, @CurrentStaff() staff: AuthenticatedStaff) {
    return this.service.importObservations(body, staff.staffId);
  }

  @Delete("price-observations/:id")
  deleteObservation(@Param("id", ParseUUIDPipe) id: string) { return this.service.deleteObservation(id); }
}
