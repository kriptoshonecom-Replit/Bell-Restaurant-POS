import Stripe from "stripe";
import { and, eq } from "drizzle-orm";
import { db, posGuests } from "@workspace/db";
import { Refusal } from "./auth";
import { failure, testStripe } from "./stripe";
import { stripePublishableKey } from "./providers";
import type { Guest } from "./guests";

type SetupInput = { requestId: string };
type SavedCard = {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  isDefault: boolean;
};

async function stripeConfig() {
  const stripe = await testStripe();
  const key = await stripePublishableKey();
  if (!stripe || !key.startsWith("pk_test_")) {
    throw new Refusal("Saved cards are only available in Stripe test mode.", 409);
  }
  return { stripe, publishableKey: key };
}

export async function webSavedCardsEnabled(): Promise<boolean> {
  return Boolean(await testStripe() && (await stripePublishableKey()).startsWith("pk_test_"));
}

function customerIdOf(
  value: string | Stripe.Customer | Stripe.DeletedCustomer | Stripe.PaymentMethod | null | undefined,
) {
  return typeof value === "string" ? value : value?.id ?? null;
}

function assertCustomer(
  customer: Stripe.Customer | Stripe.DeletedCustomer,
  guest: Guest,
): asserts customer is Stripe.Customer {
  if (
    customer.deleted ||
    customer.metadata.guestId !== guest.id ||
    customer.metadata.storeId !== guest.storeId
  ) {
    throw new Refusal("The saved-card account could not be verified. Contact the store.", 409);
  }
}

async function customerForGuest(guest: Guest, stripe: Stripe): Promise<Stripe.Customer> {
  if (guest.stripeCustomerId) {
    try {
      const customer = await stripe.customers.retrieve(guest.stripeCustomerId);
      assertCustomer(customer, guest);
      return customer;
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw new Refusal(`Could not check the saved-card account. ${failure(error)}`, 409);
    }
  }

  try {
    const customer = await stripe.customers.create(
      {
        metadata: { guestId: guest.id, storeId: guest.storeId, source: "bell_web" },
      },
      { idempotencyKey: `bell-web-customer-${guest.id}` },
    );
    const [saved] = await db.update(posGuests)
      .set({ stripeCustomerId: customer.id })
      .where(and(eq(posGuests.id, guest.id), eq(posGuests.storeId, guest.storeId)))
      .returning({ stripeCustomerId: posGuests.stripeCustomerId });
    if (saved?.stripeCustomerId !== customer.id) {
      throw new Refusal("The saved-card account could not be linked. Try again.", 409);
    }
    return customer;
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`Could not create the saved-card account. ${failure(error)}`, 409);
  }
}

async function ownedCard(
  stripe: Stripe,
  customerId: string,
  paymentMethodId: string,
): Promise<Stripe.PaymentMethod> {
  try {
    const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
    if (
      paymentMethod.livemode ||
      paymentMethod.type !== "card" ||
      customerIdOf(paymentMethod.customer) !== customerId ||
      !paymentMethod.card
    ) {
      throw new Refusal("Saved card not found.", 404);
    }
    return paymentMethod;
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`Could not check the saved card. ${failure(error)}`, 409);
  }
}

async function paymentMethodsFor(stripe: Stripe, customerId: string) {
  try {
    return await stripe.paymentMethods.list({ customer: customerId, type: "card", limit: 100 });
  } catch (error) {
    throw new Refusal(`Could not load saved cards. ${failure(error)}`, 409);
  }
}

async function listForCustomer(
  stripe: Stripe,
  customer: Stripe.Customer,
): Promise<{ enabled: boolean; defaultPaymentMethodId: string | null; cards: SavedCard[] }> {
  const [methods] = await Promise.all([
    paymentMethodsFor(stripe, customer.id),
  ]);
  const defaultId = customerIdOf(customer.invoice_settings.default_payment_method);
  const cards = methods.data
    .filter((method) => method.type === "card" && method.card && !method.livemode)
    .map((method) => ({
      id: method.id,
      brand: method.card!.brand,
      last4: method.card!.last4,
      expMonth: method.card!.exp_month,
      expYear: method.card!.exp_year,
      isDefault: method.id === defaultId,
    }));
  return {
    enabled: true,
    defaultPaymentMethodId: cards.some((card) => card.id === defaultId) ? defaultId : null,
    cards,
  };
}

export async function getWebSavedCards(guest: Guest) {
  if (!(await webSavedCardsEnabled())) {
    return { enabled: false, defaultPaymentMethodId: null, cards: [] as SavedCard[] };
  }
  const { stripe } = await stripeConfig();
  if (!guest.stripeCustomerId) {
    return { enabled: true, defaultPaymentMethodId: null, cards: [] as SavedCard[] };
  }
  const customer = await customerForGuest(guest, stripe);
  return listForCustomer(stripe, customer);
}

export async function createWebCardSetup(guest: Guest, input: SetupInput) {
  const { stripe, publishableKey: key } = await stripeConfig();
  const customer = await customerForGuest(guest, stripe);
  try {
    const setupIntent = await stripe.setupIntents.create(
      {
        customer: customer.id,
        usage: "on_session",
        allowed_payment_method_types: ["card"],
        metadata: { guestId: guest.id, storeId: guest.storeId, purpose: "web_saved_card" },
      },
      { idempotencyKey: `bell-web-setup-${guest.id}-${input.requestId}` },
    );
    if (!setupIntent.client_secret || setupIntent.livemode) {
      throw new Refusal("Stripe did not create a test card setup session.", 409);
    }
    return { clientSecret: setupIntent.client_secret, publishableKey: key };
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`Could not start card setup. ${failure(error)}`, 409);
  }
}

export async function confirmWebCardSetup(guest: Guest, setupIntentId: string) {
  const { stripe } = await stripeConfig();
  const customer = await customerForGuest(guest, stripe);
  let setupIntent: Stripe.SetupIntent;
  try {
    setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
  } catch (error) {
    throw new Refusal(`Could not verify card setup. ${failure(error)}`, 409);
  }
  if (
    setupIntent.livemode ||
    customerIdOf(setupIntent.customer) !== customer.id ||
    setupIntent.metadata?.guestId !== guest.id ||
    setupIntent.metadata?.storeId !== guest.storeId ||
    setupIntent.metadata?.purpose !== "web_saved_card" ||
    setupIntent.status !== "succeeded"
  ) {
    throw new Refusal("Stripe has not confirmed this card setup for your account.", 409);
  }
  const paymentMethodId = customerIdOf(setupIntent.payment_method);
  if (!paymentMethodId) throw new Refusal("Stripe did not attach a card to this account.", 409);
  await ownedCard(stripe, customer.id, paymentMethodId);

  const currentDefault = customerIdOf(customer.invoice_settings.default_payment_method);
  if (!currentDefault) {
    try {
      await stripe.customers.update(customer.id, {
        invoice_settings: { default_payment_method: paymentMethodId },
      });
    } catch (error) {
      throw new Refusal(`Card saved, but could not set the default card. ${failure(error)}`, 409);
    }
  }
  const refreshedCustomer = await stripe.customers.retrieve(customer.id);
  assertCustomer(refreshedCustomer, guest);
  return listForCustomer(stripe, refreshedCustomer);
}

export async function setWebDefaultPaymentMethod(guest: Guest, paymentMethodId: string) {
  const { stripe } = await stripeConfig();
  const customer = await customerForGuest(guest, stripe);
  await ownedCard(stripe, customer.id, paymentMethodId);
  try {
    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: paymentMethodId },
    });
  } catch (error) {
    throw new Refusal(`Could not set the default card. ${failure(error)}`, 409);
  }
  const refreshedCustomer = await stripe.customers.retrieve(customer.id);
  assertCustomer(refreshedCustomer, guest);
  return listForCustomer(stripe, refreshedCustomer);
}

export async function removeWebPaymentMethod(guest: Guest, paymentMethodId: string) {
  const { stripe } = await stripeConfig();
  if (!guest.stripeCustomerId) throw new Refusal("Saved card not found.", 404);
  const customer = await customerForGuest(guest, stripe);
  await ownedCard(stripe, customer.id, paymentMethodId);
  const methods = await paymentMethodsFor(stripe, customer.id);
  const remaining = methods.data.find(
    (method) => method.id !== paymentMethodId && method.type === "card" && !method.livemode,
  );
  const defaultId = customerIdOf(customer.invoice_settings.default_payment_method);

  try {
    if (defaultId === paymentMethodId) {
      await stripe.customers.update(customer.id, {
        invoice_settings: { default_payment_method: remaining?.id ?? "" },
      });
    }
    await stripe.paymentMethods.detach(paymentMethodId);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`Could not remove the saved card. ${failure(error)}`, 409);
  }
  const refreshedCustomer = await stripe.customers.retrieve(customer.id);
  assertCustomer(refreshedCustomer, guest);
  return listForCustomer(stripe, refreshedCustomer);
}

export async function validateWebPaymentMethod(
  guest: Guest,
  stripe: Stripe,
  paymentMethodId: string,
) {
  const customer = await customerForGuest(guest, stripe);
  await ownedCard(stripe, customer.id, paymentMethodId);
  return customer.id;
}
