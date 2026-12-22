-- Le taux de l'intérêt légal paraît parfois après le début du semestre : il peut manquer sans bloquer le calcul au taux de la BCE.
ALTER TABLE "ReferenceRate" ALTER COLUMN "legalRateProPct" DROP NOT NULL;
