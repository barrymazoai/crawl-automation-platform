import type { PetDepartment } from "@crawl-automation/channels-core";
import { US_PET_LABEL_FORMATS } from "@crawl-automation/v3-contracts";

export const PET_SUPPLIES = "Pet Supplies";

/**
 * Owner 2026-12-29: pet supplements are collected on amazon.com. Read on 595 excluded products of the brands we
 * already have: the supplements sit under a species' Health Supplies ("Hip & Joint Care", "Digestive Remedies",
 * "Supplements & Vitamins", "Relaxants"), next to these categories of food, toys and care. "Itch Remedies", "Eye Care"
 * and "Dental Care" hold supplements and care products alike, so a label not read there stays a Review.
 *
 * Owner 2026-12-30: care products, main food and dental sticks are never read (`labelNeverRead`; about 28% of 200
 * sampled products of 11 pet brands). "Treats", "Dental Care", "Training & Behavior Aids" and "Food Toppers" also file
 * soft chews, powders and calming aids, so their labels are still read.
 */
export const PET_DEPARTMENT: PetDepartment = {
  name: PET_SUPPLIES,
  labelFormats: US_PET_LABEL_FORMATS,
  nonSupplementCategories: [
    "Food",
    "Treats",
    "Toys",
    "Grooming",
    "Grooming & Bathing Supplies",
    "Feeding & Watering Supplies",
    "Litter & Housebreaking",
    "Houses & Habitats",
    "Stable Supplies",
    "Collars, Harnesses & Leashes",
    "Training & Behavior Aids",
    "Educational Repellents",
    "Flea & Tick Control",
    "Fly & Mosquito Control",
    "Wound Care",
    "Ear Care",
    "Dental Sticks",
    "Toothpaste",
  ],
  labelNeverRead: {
    categories: [
      "Food",
      "Toys",
      "Grooming",
      "Grooming & Bathing Supplies",
      "Feeding & Watering Supplies",
      "Litter & Housebreaking",
      "Houses & Habitats",
      "Stable Supplies",
      "Collars, Harnesses & Leashes",
      "Educational Repellents",
      "Flea & Tick Control",
      "Fly & Mosquito Control",
      "Wound Care",
      "Ear Care",
      "Dental Sticks",
    ],
    except: ["Food Toppers"],
  },
};
