/** MUI and Chakra: the common components, by export name. */
import { drawn, transparent, type ComponentSemantic, type SemanticsAdapter } from './types';

const COMPONENTS: Readonly<Record<string, ComponentSemantic>> = {
  Box: drawn('REGION'),
  Container: drawn('REGION'),
  Stack: drawn('REGION'),
  HStack: drawn('REGION'),
  VStack: drawn('REGION'),
  Flex: drawn('REGION'),
  Grid: drawn('REGION'),
  Paper: drawn('REGION'),
  Card: drawn('REGION', 'Card'),
  CardContent: drawn('REGION'),
  CardHeader: drawn('REGION'),
  CardBody: drawn('REGION'),
  CardActions: drawn('REGION'),
  AppBar: drawn('REGION', 'App bar'),
  Toolbar: drawn('REGION'),
  Typography: drawn('TEXT'),
  Text: drawn('TEXT'),
  Heading: drawn('HEADING'),
  Button: drawn('BUTTON'),
  IconButton: drawn('BUTTON', 'Icon button'),
  Link: drawn('LINK'),
  TextField: drawn('FIELD', 'Field'),
  Input: drawn('FIELD', 'Field'),
  Textarea: drawn('FIELD', 'Field'),
  Select: drawn('FIELD', 'Select'),
  Checkbox: drawn('FIELD', 'Checkbox'),
  Switch: drawn('FIELD', 'Switch'),
  Radio: drawn('FIELD', 'Radio'),
  Slider: drawn('FIELD', 'Slider'),
  Avatar: drawn('IMAGE', 'Avatar'),
  Image: drawn('IMAGE'),
  List: drawn('LIST'),
  ListItem: drawn('LIST'),
  Table: drawn('TABLE'),
  Dialog: drawn('DIALOG', 'Dialog'),
  Modal: drawn('DIALOG', 'Dialog'),
  Drawer: drawn('DIALOG', 'Drawer'),
  Tabs: drawn('LIST', 'Tabs'),
  Tab: drawn('BUTTON', 'Tab'),
  Divider: drawn('REGION', 'Divider'),
  Chip: drawn('TEXT', 'Chip'),
  Badge: drawn('TEXT', 'Badge'),
  Alert: drawn('REGION', 'Alert'),
  ThemeProvider: transparent('LIBRARY_PROVIDER'),
  ChakraProvider: transparent('LIBRARY_PROVIDER'),
  CssBaseline: transparent('SLOT'),
};

export const muiAdapter: SemanticsAdapter = {
  id: 'mui',
  matches: (specifier) =>
    specifier.startsWith('@mui/') || specifier.startsWith('@chakra-ui/') || specifier === '@mui/material',
  semanticOf: (ref) => {
    const leaf = ref.path[ref.path.length - 1];
    // `import Button from '@mui/material/Button'`: the file names the component.
    const name = leaf === 'default' ? ref.specifier.split('/').pop() : leaf;
    return name ? COMPONENTS[name] : undefined;
  },
};
