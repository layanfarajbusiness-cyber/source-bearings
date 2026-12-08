export const projectSchema = {
  parse(input: unknown) {
    return input as { name: string; description?: string };
  },
};

export const contactSchema = {
  parse(input: unknown) {
    return input as { email: string; subject: string; message: string };
  },
};

export const aiPromptSchema = {
  parse(input: unknown) {
    return input as { prompt: string };
  },
};
